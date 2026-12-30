import { parsePendingActionValue } from "../../engine/run-store.js";
import { parseRunStateValue } from "../../engine/state.js";
import type {
  EngineAction,
  RunState,
  RuntimeIdentity,
  TrajectoryEvent,
} from "../../engine/types.js";
import {
  hashSkillPackage,
  readSkillSnapshot,
} from "../../skill-runtime/snapshot.js";
import type { SkillPackage, SkillStep } from "../../skill-runtime/types.js";
import type { WorkflowDurabilityProfile } from "../../types.js";
import { sha256 } from "../../util.js";
import { validateWorkflowArtifactState } from "../artifacts.js";
import { parseWorkflowDurabilityProfile } from "../durability.js";
import {
  ARTIFACTS_PATH,
  CONTEXT_PATH,
  PENDING_PATH,
  TRAJECTORY_PATH,
  parseTrajectory,
  type WorkflowCheckpointIndexEntry,
  type WorkflowCheckpointManifest,
  type WorkflowCheckpointMaterialIdentity,
  type WorkflowCheckpointMaterialReference,
  type WorkflowCheckpointVerification,
} from "./schema.js";
import {
  artifactVersionReferences,
  currentNodeIdentity,
  identityOf,
  isRecord,
  sameIdentity,
  sameStableValue,
} from "./shared.js";
import {
  checkpointBounds,
  readRecordAndManifest,
  readReferencedContent,
} from "./store.js";

function sameActionDefinition(
  action: EngineAction,
  step: { action: SkillStep["action"] },
): boolean {
  if (action.repair) {
    return (
      action.type === "ask_user" &&
      action.stepId !== null &&
      action.repair.stepId === action.stepId &&
      action.repair.actionId === action.id &&
      action.repair.decisionId === action.decisionId &&
      action.repair.signatureHash.length === 64
    );
  }
  return (
    action.type === step.action.type &&
    action.ref === step.action.ref &&
    action.prompt === step.action.prompt &&
    action.question === step.action.question &&
    sameStableValue(action.options, step.action.options) &&
    action.decisionId === step.action.decisionId &&
    sameStableValue(action.choices, step.action.choices) &&
    sameStableValue(action.requiredInputs, step.action.requiredInputs) &&
    sameStableValue(action.rationale, step.action.rationale) &&
    sameStableValue(action.reviewer, step.action.reviewer)
  );
}

function validateArtifactContent(raw: string | null): void {
  if (raw === null) return;
  let value: unknown;
  try {
    value = JSON.parse(raw) as unknown;
  } catch (error) {
    throw new Error("Workflow checkpoint artifacts are not valid JSON", {
      cause: error,
    });
  }
  if (!isRecord(value)) {
    throw new Error("Workflow checkpoint artifacts are not an object");
  }
  for (const [key, artifact] of Object.entries(value)) {
    if (!key || typeof artifact !== "string") {
      throw new Error("Workflow checkpoint artifacts contain an invalid entry");
    }
  }
}

function validateTrajectorySemantics(
  events: readonly TrajectoryEvent[],
  state: RunState,
  pending: EngineAction | null,
): void {
  const proposals = new Map<string, EngineAction>();
  const completed = new Set<string>();
  for (const event of events) {
    if (event.type === "action_proposed") {
      if (!isRecord(event.data.action)) {
        throw new Error("Workflow checkpoint action proposal is invalid");
      }
      const action = parsePendingActionValue(event.data.action);
      if (proposals.has(action.id)) {
        throw new Error("Workflow checkpoint action proposal is duplicated");
      }
      proposals.set(action.id, action);
      continue;
    }
    if (event.type !== "action_completed") continue;
    if (!isRecord(event.data.action) || !isRecord(event.data.outcome)) {
      throw new Error("Workflow checkpoint action completion is invalid");
    }
    const action = parsePendingActionValue(event.data.action);
    const outcome = event.data.outcome;
    if (
      typeof outcome.actionId !== "string" ||
      outcome.actionId !== action.id ||
      (outcome.status !== "succeeded" && outcome.status !== "failed") ||
      typeof outcome.summary !== "string" ||
      outcome.summary.length === 0
    ) {
      throw new Error("Workflow checkpoint action outcome is invalid");
    }
    if (!proposals.has(action.id) || completed.has(action.id)) {
      throw new Error(
        "Workflow checkpoint action completion is not attributable",
      );
    }
    completed.add(action.id);
  }
  if (completed.size !== (state.workflowRuntime?.revision ?? 0)) {
    throw new Error("Workflow checkpoint trajectory revision is invalid");
  }
  for (const actionId of proposals.keys()) {
    if (!completed.has(actionId) && actionId !== pending?.id) {
      throw new Error(
        "Workflow checkpoint trajectory has an uncommitted action",
      );
    }
  }
  if (pending && !proposals.has(pending.id)) {
    throw new Error("Workflow checkpoint pending action has no proposal");
  }
}

function materialMatchesManifest(
  reference: WorkflowCheckpointMaterialReference,
  identity: WorkflowCheckpointMaterialIdentity,
): boolean {
  return sameIdentity(identityOf(reference), identity);
}

async function verifyPackageIdentity(
  runRoot: string,
  state: RunState,
  manifest: WorkflowCheckpointManifest,
): Promise<{ identity: RuntimeIdentity; package: SkillPackage }> {
  if (!state.runtimeIdentity)
    throw new Error("Workflow checkpoint state has no execution identity");
  const identity = state.runtimeIdentity;
  if (!sameStableValue(identity, manifest.execution)) {
    throw new Error(
      "Workflow checkpoint execution identity does not match state",
    );
  }
  if (state.skillHash !== identity.snapshotHash)
    throw new Error("Workflow checkpoint snapshot identity is invalid");
  const pkg = await readSkillSnapshot(runRoot, state.skillHash);
  if (!pkg.runtime)
    throw new Error("Workflow checkpoint Skill snapshot has no runtime");
  if (
    pkg.runtime.protocolHash !== identity.protocolHash ||
    !sameStableValue(pkg.runtime.nodeToStep, identity.nodeToStep) ||
    pkg.runtime.capabilityVersion !== identity.capabilityVersion ||
    pkg.runtime.resolverHash !== identity.resolverHash ||
    pkg.runtime.findingCatalogVersion !== identity.findingCatalogVersion ||
    !sameStableValue(
      pkg.runtime.durabilityProfile,
      identity.durabilityProfile,
    ) ||
    (await hashSkillPackage(pkg)) !== identity.packageHash
  ) {
    throw new Error("Workflow checkpoint package identity is invalid");
  }
  return { identity, package: pkg };
}

export async function verifyWorkflowCheckpointCandidate(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  entry: WorkflowCheckpointIndexEntry,
  options: { expectedRunId?: string; expectedExecution?: RuntimeIdentity } = {},
): Promise<WorkflowCheckpointVerification> {
  const normalizedProfile = parseWorkflowDurabilityProfile(profile);
  const bounds = checkpointBounds(normalizedProfile);
  const { record, manifest } = await readRecordAndManifest(
    runRoot,
    normalizedProfile,
    entry,
  );
  if (options.expectedRunId && manifest.runId !== options.expectedRunId) {
    throw new Error("Workflow checkpoint Run identity is invalid");
  }
  if (
    options.expectedExecution &&
    !sameStableValue(options.expectedExecution, manifest.execution)
  ) {
    throw new Error("Workflow checkpoint execution identity is invalid");
  }
  for (const [reference, manifestIdentity] of [
    [record.state, manifest.state],
    [record.context, manifest.context],
    [record.artifacts, manifest.artifacts],
    [record.trajectory, manifest.trajectory],
  ] as const) {
    if (!materialMatchesManifest(reference, manifestIdentity)) {
      throw new Error("Workflow checkpoint material identity is invalid");
    }
  }
  const stateContent = await readReferencedContent(
    runRoot,
    record.state,
    normalizedProfile.bounds.runStateBytes,
    "Workflow checkpoint state content",
  );
  if (stateContent === null)
    throw new Error("Workflow checkpoint state content is missing");
  const pendingContent = await readReferencedContent(
    runRoot,
    record.pendingAction,
    normalizedProfile.bounds.pendingActionBytes,
    "Workflow checkpoint pending action content",
  );
  const contextContent = await readReferencedContent(
    runRoot,
    record.context,
    Math.max(
      normalizedProfile.bounds.runStateBytes,
      normalizedProfile.bounds.artifactsBytes,
    ),
    "Workflow checkpoint context content",
  );
  const artifactsContent = await readReferencedContent(
    runRoot,
    record.artifacts,
    normalizedProfile.bounds.artifactsBytes,
    "Workflow checkpoint artifacts content",
  );
  const trajectoryContent = await readReferencedContent(
    runRoot,
    record.trajectory,
    normalizedProfile.bounds.trajectoryBytes,
    "Workflow checkpoint trajectory content",
  );
  if (trajectoryContent === null)
    throw new Error("Workflow checkpoint trajectory content is missing");
  validateArtifactContent(artifactsContent);
  const state = parseRunStateValue(JSON.parse(stateContent) as unknown);
  if (
    state.runId !== manifest.runId ||
    state.workflowRuntime?.revision !== manifest.revision
  ) {
    throw new Error("Workflow checkpoint state revision is invalid");
  }
  if (
    state.pendingRef !== PENDING_PATH ||
    state.trajectoryRef !== TRAJECTORY_PATH ||
    state.contextRef !== CONTEXT_PATH ||
    state.artifactsRef !== ARTIFACTS_PATH
  ) {
    throw new Error("Workflow checkpoint state references are invalid");
  }
  const verifiedPackage = await verifyPackageIdentity(runRoot, state, manifest);
  if (!verifiedPackage.package.runtime)
    throw new Error("Workflow checkpoint package has no runtime");
  if (
    !sameStableValue(
      state.runtimeIdentity?.durabilityProfile,
      normalizedProfile,
    )
  ) {
    throw new Error("Workflow checkpoint durability profile is invalid");
  }
  const pending = pendingContent
    ? parsePendingActionValue(JSON.parse(pendingContent) as unknown)
    : null;
  if (Boolean(pending) !== Boolean(state.pending))
    throw new Error("Workflow checkpoint pending state is invalid");
  if (pending && pending.id !== state.pending)
    throw new Error("Workflow checkpoint pending action id is invalid");
  if (
    (pending && state.status !== "waiting") ||
    (!pending && state.status === "waiting") ||
    (state.status === "completed" && state.currentStep !== null) ||
    (state.status === "running" &&
      (state.currentStep === null ||
        !Object.values(verifiedPackage.identity.nodeToStep).includes(
          state.currentStep,
        )))
  ) {
    throw new Error("Workflow checkpoint Run status is invalid");
  }
  if (pending) {
    if (pending.finalization) {
      const finalization = state.workflowRuntime?.finalization;
      if (
        !finalization ||
        finalization.status !== "awaiting-confirmation" ||
        !finalization.pendingConfirmation ||
        !sameStableValue(
          finalization.pendingConfirmation,
          pending.finalization,
        ) ||
        state.currentStep !== null ||
        pending.stepId !== null ||
        pending.attemptId !== undefined ||
        pending.cycleId !== undefined
      ) {
        throw new Error(
          "Workflow checkpoint pending finalization identity is invalid",
        );
      }
    } else {
      const step = verifiedPackage.package.definition.orchestration.steps?.find(
        (candidate) => candidate.id === pending.stepId,
      );
      if (!step || !sameActionDefinition(pending, step)) {
        throw new Error(
          "Workflow checkpoint pending action definition is invalid",
        );
      }
    }
  }
  if (manifest.pendingAction === null) {
    if (pending !== null || record.pendingAction.exists)
      throw new Error("Workflow checkpoint pending identity is invalid");
  } else if (
    !pending ||
    manifest.pendingAction.id !== pending.id ||
    !sameIdentity(manifest.pendingAction, identityOf(record.pendingAction))
  ) {
    throw new Error("Workflow checkpoint pending action identity is invalid");
  }
  const events = parseTrajectory(trajectoryContent, state.runId);
  validateTrajectorySemantics(events, state, pending);
  const trajectoryBytes = Buffer.byteLength(trajectoryContent, "utf8");
  if (
    manifest.trajectory.offset !== trajectoryBytes ||
    manifest.trajectory.prefixSha256 !==
      sha256(Buffer.from(trajectoryContent, "utf8"))
  ) {
    throw new Error("Workflow checkpoint trajectory boundary is invalid");
  }
  const identity = verifiedPackage.identity;
  const nodeId = currentNodeIdentity(state, identity, pending);
  const runtimeState = state.workflowRuntime;
  if (
    manifest.nodeId !== nodeId ||
    manifest.cycleId !==
      (runtimeState?.currentCycle?.id ??
        runtimeState?.currentAttempt?.cycleId ??
        null) ||
    manifest.attemptId !== (runtimeState?.currentAttempt?.id ?? null)
  ) {
    throw new Error("Workflow checkpoint Node or Attempt identity is invalid");
  }
  if (
    verifiedPackage.package.runtime.capabilityVersion !== 3 ||
    !runtimeState
  ) {
    throw new Error("Workflow checkpoint requires revisioned runtime state");
  }
  validateWorkflowArtifactState(
    verifiedPackage.package.runtime.protocol,
    state.runId,
    identity.nodeToStep,
    runtimeState,
  );
  const artifactVersions = await artifactVersionReferences(
    runRoot,
    verifiedPackage.package,
    state,
    normalizedProfile,
  );
  if (!sameStableValue(artifactVersions, manifest.artifactVersions)) {
    throw new Error("Workflow checkpoint artifact identity is invalid");
  }
  return {
    entry,
    manifest,
    record,
    state,
    pending,
    identity,
    package: verifiedPackage.package,
    contents: {
      state: stateContent,
      pendingAction: pendingContent,
      context: contextContent,
      artifacts: artifactsContent,
      trajectory: trajectoryContent,
    },
  };
}
