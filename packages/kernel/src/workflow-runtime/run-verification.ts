import {
  parsePendingActionValue,
  readPendingAction,
  readTrajectory,
} from "../engine/run-store.js";
import { parseRunStateValue } from "../engine/state.js";
import type { EngineAction, RunState } from "../engine/types.js";
import {
  hashSkillPackage,
  readSkillSnapshot,
} from "../skill-runtime/snapshot.js";
import { sha256, stableValue } from "../util.js";
import { workflowApprovalBlockers } from "./approval-requirements.js";
import { validateWorkflowArtifactState } from "./artifacts.js";
import { readWorkflowCheckpointRecoveryJournal } from "./checkpoints.js";
import { assertRuntimeStartIdentity } from "./compatibility.js";
import {
  validateWorkflowDecisionScope,
  validateWorkflowDecisionScopeDefinitionForNode,
  validateWorkflowDecisionScopeSnapshot,
} from "./decision-scope.js";
import { sameDurabilityProfile } from "./durability.js";
import {
  readWorkflowFinalizationReceipt,
  readWorkflowFinalizationTransaction,
  workflowFinalizationReceiptReference,
} from "./finalization.js";
import {
  boundWorkflowFindings,
  findingFromBlocker,
  legacyBlockersFromFindings,
  recoveryRequiredFinding,
  revisionConflictFinding,
  WORKFLOW_FINDING_CATALOG_VERSION,
  type WorkflowFinding,
} from "./findings.js";
import type { ResolvedWorkflowRunLocation } from "./location.js";
import {
  buildWorkflowRepairSignature,
  hashWorkflowRepairText,
  isWorkflowRepairAction,
  normalizeWorkflowRepairPolicy,
  parseWorkflowRepairAutomaticOperation,
} from "./repair.js";
import type { RevisionClaimInput } from "./revision-claim.js";
import {
  validateWorkflowCycleState,
  workflowCycleOwnsNode,
} from "./routing.js";
import {
  readWorkflowContentSnapshot,
  workflowContentSnapshotFindings,
} from "./snapshots.js";
import {
  readWorkflowTransitionJournal,
  type WorkflowTransitionJournal,
} from "./transition-journal.js";
import type {
  WorkflowContinuation,
  WorkflowExecutionIdentity,
  WorkflowSubmission,
} from "./types.js";
import { returnEdge, upstreamReturnRecord } from "./upstream-return.js";

import {
  checkpointRecoveryRequiredContinuation,
  withAdditionalFindings,
} from "./checkpoint-flow.js";
import {
  finalizationRecoveryRequiredContinuation,
  isWorkflowFinalizationAction,
} from "./finalization-flow.js";
import { validateDecisionInputSchema, validateReviewer } from "./gate.js";
import { continuation, terminalEvaluationResults } from "./projection.js";
import {
  usesWorkflowContentSnapshots,
  usesWorkflowFinalization,
} from "./run-lock-flow.js";
import {
  durabilityReadOptions,
  identityFromState,
  isDecisionSubmission,
  isRecord,
  sameDurableExecutionIdentity,
  sameExecutionIdentity,
  sameStableValue,
} from "./shared.js";
import { verifyStoredVerificationReceipts } from "./verification.js";

function sameStringRecord(
  left: Readonly<Record<string, string>>,
  right: Readonly<Record<string, string>>,
): boolean {
  const leftEntries = Object.entries(left).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  const rightEntries = Object.entries(right).sort(([a], [b]) =>
    a.localeCompare(b),
  );
  return JSON.stringify(leftEntries) === JSON.stringify(rightEntries);
}

export async function verifyStoredPackage(
  runRoot: string,
  state: RunState,
): Promise<{
  identity: WorkflowExecutionIdentity;
  package: Awaited<ReturnType<typeof readSkillSnapshot>>;
}> {
  const identity = identityFromState(state);
  if (identity.snapshotHash !== state.skillHash) {
    throw new Error(
      "WorkflowRuntime snapshot identity does not match Run state",
    );
  }
  const pkg = await readSkillSnapshot(runRoot, state.skillHash);
  if (!pkg.runtime) {
    throw new Error("WorkflowRuntime Skill snapshot has no compiled protocol");
  }
  if (
    identity.protocolSchemaVersion !== undefined &&
    identity.protocolSchemaVersion !== pkg.runtime.protocol.schemaVersion
  )
    throw new Error(
      "WorkflowRuntime protocol schema does not match Skill snapshot",
    );
  if (pkg.runtime.protocolHash !== identity.protocolHash) {
    throw new Error(
      "WorkflowRuntime protocol identity does not match Skill snapshot",
    );
  }
  if (!sameStringRecord(pkg.runtime.nodeToStep, identity.nodeToStep)) {
    throw new Error(
      "WorkflowRuntime Node-to-step identity does not match Skill snapshot",
    );
  }
  if (pkg.runtime.capabilityVersion !== identity.capabilityVersion) {
    throw new Error(
      "WorkflowRuntime capability identity does not match Skill snapshot",
    );
  }
  if (pkg.runtime.resolverHash !== identity.resolverHash) {
    throw new Error(
      "WorkflowRuntime resolver identity does not match Skill snapshot",
    );
  }
  if (
    identity.findingCatalogVersion !== undefined &&
    pkg.runtime.findingCatalogVersion !== identity.findingCatalogVersion
  ) {
    throw new Error(
      "WorkflowRuntime finding catalog identity does not match Skill snapshot",
    );
  }
  if (
    identity.durabilityProfile !== undefined &&
    (identity.capabilityVersion !== 3 ||
      identity.resolverHash === undefined ||
      identity.findingCatalogVersion !== WORKFLOW_FINDING_CATALOG_VERSION ||
      pkg.runtime.capabilityVersion !== 3 ||
      pkg.runtime.resolverHash === undefined ||
      pkg.runtime.findingCatalogVersion !== WORKFLOW_FINDING_CATALOG_VERSION)
  ) {
    throw new Error(
      "WorkflowRuntime durability profile requires complete execution identity",
    );
  }
  if (
    !sameDurabilityProfile(
      identity.durabilityProfile,
      pkg.runtime.durabilityProfile,
    ) ||
    !sameDurabilityProfile(
      identity.durabilityProfile,
      pkg.runtime.protocol.capabilities?.durability,
    )
  ) {
    throw new Error(
      "WorkflowRuntime durability profile identity does not match Skill snapshot",
    );
  }
  if (usesWorkflowContentSnapshots(identity.durabilityProfile)) {
    const snapshotPolicy = identity.durabilityProfile?.snapshotPolicy;
    const references = state.workflowRuntime?.contentSnapshots ?? [];
    if (!snapshotPolicy || references.length === 0) {
      throw new Error(
        "WorkflowRuntime content snapshot references are missing",
      );
    }
    for (const reference of references) {
      const snapshot = await readWorkflowContentSnapshot(
        runRoot,
        reference.hash,
        snapshotPolicy.limits.maxManifestBytes,
      );
      if (!snapshot) {
        throw new Error(
          `WorkflowRuntime content snapshot is missing: ${reference.hash}`,
        );
      }
      if (
        snapshot.complete !== reference.complete ||
        !sameStableValue(snapshot.policy, snapshotPolicy)
      ) {
        throw new Error(
          `WorkflowRuntime content snapshot identity is invalid: ${reference.hash}`,
        );
      }
    }
  }
  const packageHash = await hashSkillPackage(pkg);
  if (packageHash !== identity.packageHash) {
    throw new Error(
      "WorkflowRuntime package identity does not match Skill snapshot",
    );
  }
  const [started] = await readTrajectory(
    runRoot,
    state.trajectoryRef,
    durabilityReadOptions(state, "trajectoryBytes"),
  );
  assertRuntimeStartIdentity(
    identity,
    started?.type === "run_started" ? started.data.runtimeIdentity : undefined,
  );
  if (pkg.runtime.capabilityVersion === 3 && !state.workflowRuntime) {
    throw new Error(
      "WorkflowRuntime revisioned state is missing from Run state",
    );
  }
  if (
    pkg.runtime.capabilityVersion === 3 &&
    state.workflowRuntime?.currentAttempt &&
    state.workflowRuntime.currentAttempt.stepId !== state.currentStep
  ) {
    throw new Error("WorkflowRuntime current Attempt does not match Run step");
  }
  if (pkg.runtime.capabilityVersion !== 3 && state.workflowRuntime) {
    throw new Error(
      "WorkflowRuntime revisioned state is not valid for a legacy Run",
    );
  }
  if (pkg.runtime.capabilityVersion === 3 && state.workflowRuntime) {
    validateWorkflowCycleState(
      pkg.runtime.protocol,
      state.runId,
      state.workflowRuntime,
    );
    const cycleById = new Map(
      state.workflowRuntime.cycles.map((cycle) => [cycle.id, cycle]),
    );
    for (const visit of state.workflowRuntime.visits) {
      const nodeId = Object.entries(identity.nodeToStep).find(
        ([, stepId]) => stepId === visit.stepId,
      )?.[0];
      if (!nodeId) {
        throw new Error("WorkflowRuntime visit has an unknown Node identity");
      }
      if (visit.cycleId !== null) {
        const cycle = cycleById.get(visit.cycleId);
        const plan = pkg.runtime.protocol.cycles?.find(
          (candidate) => candidate.key === cycle?.key,
        );
        if (!cycle || !plan) {
          throw new Error(
            "WorkflowRuntime visit has an unknown Cycle identity",
          );
        }
        if (!workflowCycleOwnsNode(pkg.runtime.protocol, cycle.key, nodeId)) {
          throw new Error("WorkflowRuntime visit has an invalid Cycle Node");
        }
      }
    }
    if (state.currentStep !== null) {
      const currentNodeId = Object.entries(identity.nodeToStep).find(
        ([, stepId]) => stepId === state.currentStep,
      )?.[0];
      if (!currentNodeId) {
        throw new Error("WorkflowRuntime current Node identity is invalid");
      }
      const inCycle = state.workflowRuntime.cycles.some((cycle) =>
        workflowCycleOwnsNode(pkg.runtime!.protocol, cycle.key, currentNodeId),
      );
      if (inCycle !== Boolean(state.workflowRuntime.currentCycle)) {
        throw new Error("WorkflowRuntime current Cycle position is invalid");
      }
      if (
        state.workflowRuntime.currentCycle &&
        !workflowCycleOwnsNode(
          pkg.runtime.protocol,
          state.workflowRuntime.currentCycle.key,
          currentNodeId,
        )
      ) {
        throw new Error("WorkflowRuntime current Cycle position is invalid");
      }
    } else if (state.workflowRuntime.currentCycle) {
      throw new Error("WorkflowRuntime current Cycle position is invalid");
    }
    validateWorkflowArtifactState(
      pkg.runtime.protocol,
      state.runId,
      identity.nodeToStep,
      state.workflowRuntime,
    );
  }
  await verifyStoredVerificationReceipts(runRoot, state, identity, pkg);
  const verificationReceiptIds = new Set(
    state.workflowRuntime?.verificationReceipts.map(
      (reference) => reference.receiptId,
    ) ?? [],
  );
  for (const visit of state.workflowRuntime?.visits ?? []) {
    for (const outcome of visit.outcomes) {
      for (const receiptId of outcome.verificationReceiptIds ?? []) {
        if (!verificationReceiptIds.has(receiptId)) {
          throw new Error(
            `WorkflowRuntime verification receipt reference is unknown: ${receiptId}`,
          );
        }
      }
    }
  }
  for (const receipt of state.workflowRuntime?.decisionReceipts ?? []) {
    for (const verificationReceiptId of receipt.verificationReceiptIds ?? []) {
      if (!verificationReceiptIds.has(verificationReceiptId)) {
        throw new Error(
          `WorkflowRuntime Decision Receipt references an unknown Verification Receipt: ${verificationReceiptId}`,
        );
      }
    }
    if (
      receipt.runId !== state.runId ||
      receipt.protocolHash !== identity.protocolHash ||
      receipt.packageHash !== identity.packageHash ||
      receipt.snapshotHash !== identity.snapshotHash ||
      receipt.resultingRevision !== receipt.revision + 1 ||
      receipt.resultingRevision > (state.workflowRuntime?.revision ?? 0)
    ) {
      throw new Error("WorkflowRuntime Decision Receipt identity is invalid");
    }
    const visit = state.workflowRuntime?.visits.find(
      (candidate) => candidate.attemptId === receipt.attemptId,
    );
    const nodeId = visit
      ? Object.entries(identity.nodeToStep).find(
          ([, stepId]) => stepId === visit.stepId,
        )?.[0]
      : undefined;
    const outcome = visit?.outcomes.find(
      (candidate) => candidate.actionId === receipt.actionId,
    );
    const node = nodeId
      ? pkg.runtime.protocol.nodes.find((candidate) => candidate.id === nodeId)
      : undefined;
    const choice = node?.decision?.choices.find(
      (candidate) => candidate.id === receipt.choiceId,
    );
    if (
      !visit ||
      !nodeId ||
      receipt.nodeId !== nodeId ||
      !outcome ||
      outcome.status !== "succeeded" ||
      !node?.decision ||
      receipt.decisionId !== node.decision.id ||
      !choice
    ) {
      throw new Error("WorkflowRuntime Decision Receipt context is invalid");
    }
    if (receipt.cycleId !== visit.cycleId) {
      throw new Error("WorkflowRuntime Decision Receipt Cycle is invalid");
    }
    validateReviewer(receipt.reviewer, node.decision.reviewer);
    if (
      receipt.upstreamReturn ||
      returnEdge(pkg.runtime.protocol, node.id, receipt.choiceId)
    ) {
      const runtime = state.workflowRuntime!;
      const history = {
        ...runtime,
        visits: runtime.visits.filter(
          (item) => item.visitOrdinal <= visit.visitOrdinal,
        ),
        decisionReceipts: runtime.decisionReceipts.filter(
          (item) => item.resultingRevision <= receipt.revision,
        ),
      };
      const expected = upstreamReturnRecord(
        pkg.runtime.protocol,
        identity.nodeToStep,
        history,
        node.id,
        receipt.choiceId,
      );
      if (
        !expected ||
        !sameStableValue(expected, receipt.upstreamReturn) ||
        !receipt.scope?.artifacts.length ||
        !receipt.rationale?.trim() ||
        typeof receipt.inputs["new-scope"] !== "string" ||
        !receipt.inputs["new-scope"].trim()
      )
        throw new Error("Invalid scoped upstream return receipt");
    }
    validateDecisionInputSchema(
      choice.inputs ?? node.decision.inputs ?? { type: "object", fields: [] },
      receipt.inputs,
    );
    if (node.decision.rationale?.required && !receipt.rationale) {
      throw new Error("WorkflowRuntime Decision Receipt rationale is invalid");
    }
    if (receipt.scope) {
      validateWorkflowDecisionScopeDefinitionForNode(
        pkg,
        receipt.nodeId,
        receipt.scope,
      );
      await validateWorkflowDecisionScopeSnapshot(
        runRoot,
        pkg,
        state,
        receipt.scope,
        { requireCurrentScope: false, verifyArtifactContent: false },
      );
    }
  }
  if (
    pkg.runtime.protocol.edges.some((edge) => edge.maxReturns !== undefined)
  ) {
    const trajectory = await readTrajectory(
      runRoot,
      state.trajectoryRef,
      durabilityReadOptions(state, "trajectoryBytes"),
    );
    const recorded = trajectory
      .filter((event) => {
        const outcome = event.data.outcome;
        return (
          event.type === "action_completed" &&
          isRecord(outcome) &&
          outcome.kind === "decision" &&
          typeof outcome.nodeId === "string" &&
          typeof outcome.choiceId === "string" &&
          returnEdge(pkg.runtime!.protocol, outcome.nodeId, outcome.choiceId)
        );
      })
      .map((event) => event.data.decisionReceipt);
    const receipts =
      state.workflowRuntime?.decisionReceipts.filter(
        (receipt) => receipt.upstreamReturn,
      ) ?? [];
    if (!sameStableValue(receipts, recorded))
      throw new Error(
        "Upstream return receipts do not match the Run trajectory",
      );
  }
  return { identity, package: pkg };
}

async function verifyStoredRepairEpisode(
  runRoot: string,
  state: RunState,
  identity: WorkflowExecutionIdentity,
): Promise<void> {
  const episode = state.workflowRuntime?.repairEpisode;
  if (!episode) {
    if (identity.durabilityProfile?.capabilities.includes("repair-policy")) {
      throw new Error("WorkflowRuntime repair episode is missing");
    }
    return;
  }
  if (!identity.durabilityProfile?.capabilities.includes("repair-policy")) {
    throw new Error(
      "WorkflowRuntime repair episode has no repair-policy capability",
    );
  }
  const expectedExecutionHash = sha256(JSON.stringify(stableValue(identity)));
  if (
    episode.signature &&
    (episode.signature.protocolHash !== identity.protocolHash ||
      episode.signature.executionHash !== expectedExecutionHash)
  ) {
    throw new Error(
      "WorkflowRuntime repair signature is not bound to Run identity",
    );
  }
  const trajectory = await readTrajectory(
    runRoot,
    state.trajectoryRef,
    durabilityReadOptions(state, "trajectoryBytes"),
  );
  const proof: Array<{
    kind: "failure" | "decision" | "override";
    signatureHash: string;
    actionId?: string;
    decisionId?: string;
    choiceId?: string;
    outcome?: string;
    reviewer?: { subject: string; authorities: string[] };
    rationaleHash?: string | null;
    hypothesisHash?: string | null;
    findingCodes?: string[];
    failedReceiptCoverage?: string[];
    failedAcceptanceCoverage?: string[];
    scopeIdentities?: string[];
    snapshotIdentities?: string[];
    artifactIdentities?: string[];
    disposition?: string;
    reasonCode?: string;
    consecutiveFailures?: number;
    totalFailures?: number;
    remainingFailures?: number;
    overrideAccepted?: boolean;
    automaticRepair?: {
      id: string;
      operation: "workflow.resume";
      idempotent: true;
      maxExecutions: number;
    };
  }> = [];
  for (const event of trajectory) {
    if (event.type !== "action_completed" || !isRecord(event.data.outcome)) {
      continue;
    }
    const outcome = event.data.outcome;
    if (
      isRecord(outcome.repairFailure) &&
      isRecord(outcome.repairFailure.signature)
    ) {
      const rawSignature = outcome.repairFailure.signature;
      const signature = buildWorkflowRepairSignature({
        protocolHash: rawSignature.protocolHash as string,
        executionHash: rawSignature.executionHash as string,
        actionId: rawSignature.actionId as string | null,
        attemptId: rawSignature.attemptId as string | null,
        nodeId: rawSignature.nodeId as string | null,
        cycleId: rawSignature.cycleId as string | null,
        visitOrdinal: rawSignature.visitOrdinal as number | null,
        findingCodes: rawSignature.findingCodes as string[],
        failedReceiptCoverage: rawSignature.failedReceiptCoverage as string[],
        failedAcceptanceCoverage:
          rawSignature.failedAcceptanceCoverage as string[],
        scopeIdentities: rawSignature.scopeIdentities as string[],
        snapshotIdentities: rawSignature.snapshotIdentities as string[],
        artifactIdentities: rawSignature.artifactIdentities as string[],
      });
      if (rawSignature.signatureHash !== signature.signatureHash) {
        throw new Error(
          "WorkflowRuntime repair failure signature is not canonical",
        );
      }
      if (
        rawSignature.protocolHash !== identity.protocolHash ||
        rawSignature.executionHash !== expectedExecutionHash
      ) {
        throw new Error(
          "WorkflowRuntime repair failure identity is not bound to Run",
        );
      }
      const automaticRepair =
        outcome.repairFailure.automaticRepair === null ||
        outcome.repairFailure.automaticRepair === undefined
          ? undefined
          : parseWorkflowRepairAutomaticOperation(
              outcome.repairFailure.automaticRepair,
            );
      proof.push({
        kind: "failure",
        signatureHash: signature.signatureHash,
        findingCodes: signature.findingCodes,
        failedReceiptCoverage: signature.failedReceiptCoverage,
        failedAcceptanceCoverage: signature.failedAcceptanceCoverage,
        scopeIdentities: signature.scopeIdentities,
        snapshotIdentities: signature.snapshotIdentities,
        artifactIdentities: signature.artifactIdentities,
        disposition: outcome.repairFailure.disposition as string,
        reasonCode: outcome.repairFailure.reasonCode as string,
        consecutiveFailures: outcome.repairFailure
          .consecutiveFailures as number,
        totalFailures: outcome.repairFailure.totalFailures as number,
        remainingFailures: outcome.repairFailure.remainingFailures as number,
        overrideAccepted: outcome.repairFailure.overrideAccepted as boolean,
        ...(automaticRepair ? { automaticRepair } : {}),
      });
    }
    if (isRecord(outcome.repairDecision)) {
      const repairDecision = outcome.repairDecision;
      if (
        typeof repairDecision.signatureHash !== "string" ||
        !/^[a-f0-9]{64}$/u.test(repairDecision.signatureHash)
      ) {
        throw new Error("WorkflowRuntime repair decision signature is invalid");
      }
      if (
        typeof repairDecision.decisionId !== "string" ||
        typeof repairDecision.choiceId !== "string" ||
        (repairDecision.outcome !== "retry" &&
          repairDecision.outcome !== "stop" &&
          repairDecision.outcome !== "contract-change") ||
        !isRecord(repairDecision.reviewer) ||
        typeof repairDecision.reviewer.subject !== "string" ||
        !Array.isArray(repairDecision.reviewer.authorities) ||
        repairDecision.reviewer.authorities.some(
          (authority) => typeof authority !== "string",
        )
      ) {
        throw new Error("WorkflowRuntime repair decision evidence is invalid");
      }
      const hypothesis =
        typeof repairDecision.hypothesis === "string"
          ? repairDecision.hypothesis.trim()
          : "";
      const rationale =
        typeof repairDecision.rationale === "string"
          ? repairDecision.rationale.trim()
          : "";
      proof.push({
        kind: hypothesis.length > 0 ? "override" : "decision",
        signatureHash: repairDecision.signatureHash as string,
        actionId: outcome.actionId as string,
        decisionId: repairDecision.decisionId as string,
        choiceId: repairDecision.choiceId as string,
        outcome: repairDecision.outcome as string,
        reviewer: {
          subject: repairDecision.reviewer.subject,
          authorities: [...repairDecision.reviewer.authorities].sort(
            (left, right) => left.localeCompare(right),
          ),
        },
        ...(hypothesis.length > 0
          ? {
              rationaleHash: hashWorkflowRepairText(rationale),
              hypothesisHash: hashWorkflowRepairText(hypothesis),
            }
          : {
              rationaleHash:
                rationale.length > 0 ? hashWorkflowRepairText(rationale) : null,
            }),
      });
    }
  }
  if (proof.length !== episode.history.length) {
    throw new Error(
      "WorkflowRuntime repair history is detached from trajectory",
    );
  }
  for (const [index, record] of episode.history.entries()) {
    const evidence = proof[index];
    if (!evidence || record.kind !== evidence.kind) {
      throw new Error("WorkflowRuntime repair history order is invalid");
    }
    if (record.signatureHash !== evidence.signatureHash) {
      throw new Error("WorkflowRuntime repair history signature is invalid");
    }
    if (record.kind === "failure") {
      if (
        !sameStableValue(record.findingCodes, evidence.findingCodes) ||
        !sameStableValue(
          record.failedReceiptCoverage,
          evidence.failedReceiptCoverage,
        ) ||
        !sameStableValue(
          record.failedAcceptanceCoverage,
          evidence.failedAcceptanceCoverage,
        ) ||
        !sameStableValue(record.scopeIdentities, evidence.scopeIdentities) ||
        !sameStableValue(
          record.snapshotIdentities,
          evidence.snapshotIdentities,
        ) ||
        !sameStableValue(
          record.artifactIdentities,
          evidence.artifactIdentities,
        ) ||
        record.disposition !== evidence.disposition ||
        record.reasonCode !== evidence.reasonCode ||
        record.consecutiveFailures !== evidence.consecutiveFailures ||
        record.totalFailures !== evidence.totalFailures ||
        record.remainingFailures !== evidence.remainingFailures ||
        record.overrideAccepted !== evidence.overrideAccepted ||
        !sameStableValue(record.automaticRepair, evidence.automaticRepair)
      ) {
        throw new Error("WorkflowRuntime repair failure coverage is invalid");
      }
      continue;
    }
    if (record.kind === "decision") {
      if (
        record.actionId !== evidence.actionId ||
        record.decisionId !== evidence.decisionId ||
        record.choiceId !== evidence.choiceId ||
        record.outcome !== evidence.outcome ||
        !sameStableValue(record.reviewer, evidence.reviewer) ||
        record.rationaleHash !== evidence.rationaleHash
      ) {
        throw new Error("WorkflowRuntime repair decision history is invalid");
      }
    } else if (
      record.actionId !== evidence.actionId ||
      record.decisionId !== evidence.decisionId ||
      record.choiceId !== evidence.choiceId ||
      record.outcome !== evidence.outcome ||
      !sameStableValue(record.reviewer, evidence.reviewer) ||
      record.rationaleHash !== evidence.rationaleHash ||
      record.hypothesisHash !== evidence.hypothesisHash
    ) {
      throw new Error("WorkflowRuntime repair override history is invalid");
    }
  }
}

export async function verifyStoredRun(
  location: ResolvedWorkflowRunLocation,
): Promise<{
  runRoot: string;
  state: RunState;
  identity: WorkflowExecutionIdentity;
  package: Awaited<ReturnType<typeof readSkillSnapshot>>;
  pending: EngineAction | null;
}> {
  const state = await location.readState();
  if (!state) throw new Error(`No Badger Run found in: ${location.runRoot}`);
  const verified = await verifyStoredPackage(location.runRoot, state);
  const pending = await verifyStoredAction(
    location.runRoot,
    state,
    verified.identity,
    verified.package,
  );
  const finalization = state.workflowRuntime?.finalization;
  const finalizationDefinition =
    verified.package.runtime?.protocol.finalization;
  if (
    finalization &&
    (!finalizationDefinition ||
      !usesWorkflowFinalization(verified.identity.durabilityProfile))
  ) {
    throw new Error(
      "WorkflowRuntime finalization state is not declared by the Run",
    );
  }
  if (
    finalizationDefinition &&
    usesWorkflowFinalization(verified.identity.durabilityProfile) &&
    state.status === "completed" &&
    finalization?.status !== "committed"
  ) {
    throw new Error(
      "WorkflowRuntime completed Run lacks committed finalization",
    );
  }
  if (finalization?.status === "committed" || finalization?.receipt) {
    const profile = verified.identity.durabilityProfile;
    const reference = finalization.receipt;
    if (!profile || !reference) {
      throw new Error("WorkflowRuntime finalization receipt is missing");
    }
    const receipt = await readWorkflowFinalizationReceipt(
      location.runRoot,
      reference.receiptHash,
      profile,
    );
    if (
      !receipt ||
      !sameStableValue(workflowFinalizationReceiptReference(receipt), reference)
    ) {
      throw new Error(
        "WorkflowRuntime finalization receipt identity is invalid",
      );
    }
  }
  await verifyStoredRepairEpisode(location.runRoot, state, verified.identity);
  return { state, ...verified, pending, runRoot: location.runRoot };
}

export type VerifiedWorkflowRun = Awaited<ReturnType<typeof verifyStoredRun>>;

export class WorkflowRevisionConflictError extends Error {
  constructor(
    readonly verified: VerifiedWorkflowRun,
    readonly finding: WorkflowFinding,
  ) {
    super(finding.message);
    this.name = "WorkflowRevisionConflictError";
  }
}

function durableSubmissionConflict(
  verified: VerifiedWorkflowRun,
  submission: WorkflowSubmission,
): WorkflowFinding | undefined {
  if (verified.identity.durabilityProfile === undefined) return undefined;
  const runtimeState = verified.state.workflowRuntime;
  if (!runtimeState) {
    throw new Error("Durable WorkflowRuntime state is missing");
  }
  if (!submission.runId) {
    throw new Error("Durable submission runId is required");
  }
  if (submission.revision === undefined) {
    throw new Error("Durable submission revision is required");
  }
  if (!submission.execution) {
    throw new Error("Durable submission execution identity is required");
  }
  let identityMatches = sameDurableExecutionIdentity(
    submission.execution,
    verified.identity,
  );
  if (isDecisionSubmission(submission)) {
    const flatIdentity = [
      submission.protocolHash,
      submission.packageHash,
      submission.snapshotHash,
    ];
    if (flatIdentity.some((value) => value !== undefined)) {
      identityMatches =
        identityMatches &&
        submission.protocolHash === verified.identity.protocolHash &&
        submission.packageHash === verified.identity.packageHash &&
        submission.snapshotHash === verified.identity.snapshotHash;
    }
  }
  const currentActionId =
    verified.pending?.id ?? verified.state.pending ?? null;
  if (
    submission.runId !== verified.state.runId ||
    submission.revision !== runtimeState.revision ||
    submission.actionId !== currentActionId ||
    !identityMatches
  ) {
    return revisionConflictFinding(runtimeState.revision, currentActionId);
  }
  return undefined;
}

export function throwOnDurableSubmissionConflict(
  verified: VerifiedWorkflowRun,
  submission: WorkflowSubmission,
): void {
  const finding = durableSubmissionConflict(verified, submission);
  if (finding) throw new WorkflowRevisionConflictError(verified, finding);
}

export async function assertRevisionFence(
  location: ResolvedWorkflowRunLocation,
  input: RevisionClaimInput,
  checkPendingAction = true,
): Promise<void> {
  const state = await location.readState();
  if (!state) {
    throw new Error("WorkflowRuntime Run disappeared during submission");
  }
  const currentRevision =
    state.workflowRuntime?.revision ??
    state.retries[input.expectedActionId] ??
    0;
  const currentActionId = state.pending;
  const pending = checkPendingAction
    ? await readPendingAction(
        location.runRoot,
        state.pendingRef,
        durabilityReadOptions(state, "pendingActionBytes"),
      )
    : null;
  if (
    state.runId !== input.runId ||
    currentRevision !== input.expectedRevision ||
    currentActionId !== input.expectedActionId ||
    (checkPendingAction &&
      (!pending || pending.id !== input.expectedActionId)) ||
    !state.runtimeIdentity ||
    !sameExecutionIdentity(identityFromState(state), input.execution)
  ) {
    const current = await verifyStoredRun(location);
    throw new WorkflowRevisionConflictError(
      current,
      revisionConflictFinding(currentRevision, currentActionId),
    );
  }
}

export async function continuationFromVerifiedRun(
  verified: VerifiedWorkflowRun,
  runRoot: string,
): Promise<WorkflowContinuation> {
  const trajectory = await readTrajectory(
    runRoot,
    verified.state.trajectoryRef,
    durabilityReadOptions(verified.state, "trajectoryBytes"),
  );
  const base = await continuation(
    {
      state: verified.state,
      action: verified.pending,
      evals:
        verified.state.status === "completed"
          ? terminalEvaluationResults(trajectory)
          : [],
      ...(verified.pending
        ? {}
        : {
            reason:
              verified.state.status === "running"
                ? "Run has no pending action"
                : verified.state.status === "failed"
                  ? `Run is ${verified.state.status}`
                  : undefined,
          }),
    },
    verified.identity,
    verified,
  );
  const snapshotFindings: WorkflowFinding[] = [];
  const snapshotPolicy = verified.identity.durabilityProfile?.snapshotPolicy;
  if (
    usesWorkflowContentSnapshots(verified.identity.durabilityProfile) &&
    snapshotPolicy
  ) {
    for (const reference of verified.state.workflowRuntime?.contentSnapshots ??
      []) {
      const snapshot = await readWorkflowContentSnapshot(
        runRoot,
        reference.hash,
        snapshotPolicy.limits.maxManifestBytes,
      );
      if (snapshot)
        snapshotFindings.push(...workflowContentSnapshotFindings(snapshot));
    }
  }
  const approvals =
    base.currentNode &&
    !base.pendingAction?.repair &&
    !base.pendingAction?.finalization &&
    base.pendingAction
      ? await workflowApprovalBlockers(
          runRoot,
          verified.package.runtime!.protocol,
          verified.identity.nodeToStep,
          base.currentNode,
          verified.state.workflowRuntime,
        )
      : [];
  return withAdditionalFindings(
    base,
    [
      ...snapshotFindings,
      ...approvals.map((blocker) =>
        findingFromBlocker(blocker, {
          actionId: verified.pending?.id,
          nodeId: base.currentNode,
        }),
      ),
    ],
    approvals.length ? "blocked" : base.disposition,
  );
}

/**
 * The blocked continuation a pending transition, checkpoint recovery, or
 * finalization transaction forces until `recover` resolves it; null when none
 * is pending, and undefined when there is no Run.
 */
export async function pendingRecoveryContinuation(
  location: ResolvedWorkflowRunLocation,
): Promise<WorkflowContinuation | null | undefined> {
  const journal = await readWorkflowTransitionJournal(location.runRoot);
  if (journal) return recoveryRequiredContinuation(location, journal);
  const checkpointRecovery = await readWorkflowCheckpointRecoveryJournal(
    location.runRoot,
  );
  if (checkpointRecovery) {
    return checkpointRecoveryRequiredContinuation(location, checkpointRecovery);
  }
  try {
    const storedState = await location.readState();
    if (!storedState) return undefined;
    const profile = storedState.runtimeIdentity?.durabilityProfile;
    if (profile?.capabilities.includes("transactional-finalization")) {
      const transaction = await readWorkflowFinalizationTransaction(
        location.runRoot,
        profile,
      );
      if (transaction) {
        return finalizationRecoveryRequiredContinuation(location, transaction);
      }
    }
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") return undefined;
    throw error;
  }
  return null;
}

export async function conflictContinuation(
  verified: VerifiedWorkflowRun,
  finding: WorkflowFinding,
): Promise<WorkflowContinuation> {
  const base = await continuation(
    {
      state: verified.state,
      action: verified.pending,
      evals: [],
    },
    verified.identity,
    verified,
  );
  const projected = boundWorkflowFindings([finding]);
  return {
    ...base,
    disposition: "blocked",
    findings: projected.findings,
    findingSummary: projected.summary,
    requiresUserDecision: projected.findings.some(
      (candidate) => candidate.requiresUserDecision,
    ),
    blockers: legacyBlockersFromFindings("blocked", projected.findings),
  };
}

function journalIntendedState(journal: WorkflowTransitionJournal): RunState {
  const record = journal.records.find(
    (candidate) => candidate.kind === "state",
  );
  if (!record || record.intended.content === null) {
    throw new Error("Workflow transition journal has no intended Run state");
  }
  return parseRunStateValue(JSON.parse(record.intended.content) as unknown);
}

export async function recoveryRequiredContinuation(
  location: ResolvedWorkflowRunLocation,
  journal: WorkflowTransitionJournal,
): Promise<WorkflowContinuation> {
  const stateRecord = journal.records.find(
    (candidate) => candidate.kind === "state",
  );
  if (!stateRecord) {
    throw new Error("Workflow transition journal has no state record");
  }
  const declaredStates = [
    stateRecord.previous.content === null
      ? undefined
      : {
          label: "previous" as const,
          state: parseRunStateValue(
            JSON.parse(stateRecord.previous.content) as unknown,
          ),
        },
    stateRecord.intended.content === null
      ? undefined
      : {
          label: "intended" as const,
          state: parseRunStateValue(
            JSON.parse(stateRecord.intended.content) as unknown,
          ),
        },
  ].filter((candidate): candidate is NonNullable<typeof candidate> =>
    Boolean(candidate),
  );
  let current: RunState | null = null;
  try {
    current = await location.readState();
  } catch {
    current = null;
  }
  const selected =
    declaredStates.find(
      (candidate) =>
        current !== null &&
        JSON.stringify(stableValue(candidate.state)) ===
          JSON.stringify(stableValue(current)),
    ) ??
    declaredStates.find((candidate) => candidate.label === "previous") ??
    declaredStates.find((candidate) => candidate.label === "intended");
  if (!selected) {
    throw new Error("Workflow transition journal has no usable Run state");
  }
  const state = selected.state;
  let action: EngineAction | null = null;
  if (state.pending) {
    const record = journal.records.find(
      (candidate) =>
        candidate.path === state.pendingRef &&
        candidate[selected.label].content !== null,
    );
    const content = record?.[selected.label].content;
    if (content !== undefined && content !== null) {
      action = parsePendingActionValue(JSON.parse(content) as unknown);
    }
  }
  // The journal may still be staging Run records. Only the immutable package
  // is needed to describe receipt outputs before recovery commits those records.
  const pkg = await readSkillSnapshot(
    location.runRoot,
    journal.execution.snapshotHash,
  );
  const base = await continuation(
    { state, action, evals: [] },
    journal.execution,
    {
      package: pkg,
      runRoot: location.runRoot,
    },
  );
  const projected = boundWorkflowFindings([
    recoveryRequiredFinding(
      state.workflowRuntime?.revision ?? journal.previous.revision,
      state.pending,
    ),
  ]);
  return {
    ...base,
    disposition: "blocked",
    findings: projected.findings,
    findingSummary: projected.summary,
    requiresUserDecision: projected.findings.some(
      (finding) => finding.requiresUserDecision,
    ),
    blockers: legacyBlockersFromFindings("blocked", projected.findings),
  };
}

async function verifyStoredAction(
  runRoot: string,
  state: RunState,
  identity: WorkflowExecutionIdentity,
  pkg: Awaited<ReturnType<typeof readSkillSnapshot>>,
): Promise<EngineAction | null> {
  const action = await readPendingAction(
    runRoot,
    state.pendingRef,
    durabilityReadOptions(state, "pendingActionBytes"),
  );
  if (state.status === "waiting") {
    if (!state.pending || !action || action.id !== state.pending) {
      throw new Error(
        "WorkflowRuntime pending action does not match Run state",
      );
    }
    if (isWorkflowFinalizationAction(action)) {
      const finalization = state.workflowRuntime?.finalization;
      if (
        !finalization ||
        finalization.status !== "awaiting-confirmation" ||
        !finalization.pendingConfirmation ||
        !sameStableValue(
          finalization.pendingConfirmation,
          action.finalization,
        ) ||
        state.currentStep !== null ||
        action.stepId !== null ||
        action.attemptId !== undefined ||
        action.cycleId !== undefined
      ) {
        throw new Error(
          "WorkflowRuntime pending finalization confirmation identity is invalid",
        );
      }
      return action;
    }
    if (isWorkflowRepairAction(action)) {
      const pendingRepair =
        state.workflowRuntime?.repairEpisode?.pendingDecision;
      const episode = state.workflowRuntime?.repairEpisode;
      const latestFailure = [...(episode?.history ?? [])]
        .reverse()
        .find((record) => record.kind === "failure");
      const policy = identity.durabilityProfile?.repairPolicy;
      const normalizedPolicy = policy
        ? normalizeWorkflowRepairPolicy(policy)
        : undefined;
      if (
        !pendingRepair ||
        !episode ||
        !sameStableValue(action.repair, pendingRepair) ||
        pendingRepair.stepId !== action.stepId ||
        state.currentStep !== action.stepId ||
        identity.nodeToStep[pendingRepair.nodeId] !== pendingRepair.stepId ||
        pendingRepair.failureRevision !== state.workflowRuntime?.revision ||
        latestFailure?.revision !== pendingRepair.failureRevision ||
        pendingRepair.signatureHash !== episode.signature?.signatureHash ||
        !normalizedPolicy ||
        !sameStableValue(
          pendingRepair.choices,
          normalizedPolicy.allowedChoices,
        ) ||
        !sameStableValue(pendingRepair.rationale, normalizedPolicy.rationale) ||
        !sameStableValue(pendingRepair.reviewer, normalizedPolicy.reviewer)
      ) {
        throw new Error(
          "WorkflowRuntime pending repair decision identity is invalid",
        );
      }
      return action;
    }
    if (action.type === "invoke_skill" || action.type === "ask_user") {
      if (
        !action.stepId ||
        !Object.values(identity.nodeToStep).includes(action.stepId)
      ) {
        throw new Error(
          "WorkflowRuntime pending action has an unknown workflow step",
        );
      }
      if (state.currentStep !== action.stepId) {
        throw new Error(
          "WorkflowRuntime current Node does not match pending action",
        );
      }
    } else if (action.type !== "checkpoint") {
      throw new Error(
        "WorkflowRuntime pending action is not a compiled action",
      );
    } else if (state.currentStep !== action.stepId) {
      throw new Error(
        "WorkflowRuntime current Node does not match pending action",
      );
    }
    const step = pkg.definition.orchestration.steps?.find(
      (candidate) => candidate.id === action.stepId,
    );
    if (
      !step ||
      step.action.type !== action.type ||
      step.action.ref !== action.ref ||
      step.action.prompt !== action.prompt ||
      step.action.question !== action.question ||
      JSON.stringify(stableValue(step.action.options)) !==
        JSON.stringify(stableValue(action.options)) ||
      step.action.decisionId !== action.decisionId ||
      JSON.stringify(stableValue(step.action.choices)) !==
        JSON.stringify(stableValue(action.choices)) ||
      JSON.stringify(stableValue(step.action.requiredInputs)) !==
        JSON.stringify(stableValue(action.requiredInputs)) ||
      JSON.stringify(stableValue(step.action.rationale)) !==
        JSON.stringify(stableValue(action.rationale)) ||
      JSON.stringify(stableValue(step.action.reviewer)) !==
        JSON.stringify(stableValue(action.reviewer))
    ) {
      throw new Error(
        "WorkflowRuntime pending action does not match compiled step",
      );
    }
    if (pkg.runtime?.capabilityVersion === 3) {
      const attempt = state.workflowRuntime?.currentAttempt;
      if (
        !attempt ||
        action.attemptId !== attempt.id ||
        action.cycleId !== attempt.cycleId ||
        action.visitOrdinal !== attempt.visitOrdinal ||
        action.retryOrdinal !== attempt.retryOrdinal
      ) {
        throw new Error(
          "WorkflowRuntime pending action does not match current Attempt",
        );
      }
    }
    if (action.type === "ask_user") {
      const nodeId = Object.entries(identity.nodeToStep).find(
        ([, stepId]) => stepId === action.stepId,
      )?.[0];
      const node = pkg.runtime?.protocol.nodes.find(
        (candidate) => candidate.id === nodeId,
      );
      if (node?.decision?.scope) {
        await validateWorkflowDecisionScope(runRoot, pkg, state, action);
        const trajectory = await readTrajectory(
          runRoot,
          state.trajectoryRef,
          durabilityReadOptions(state, "trajectoryBytes"),
        );
        const proposal = trajectory
          .slice()
          .reverse()
          .find(
            (event) =>
              event.type === "action_proposed" &&
              isRecord(event.data.action) &&
              event.data.action.id === action.id,
          );
        if (!proposal || !isRecord(proposal.data.action)) {
          throw new Error(
            "WorkflowRuntime scoped decision has no durable action proposal",
          );
        }
        if (
          JSON.stringify(stableValue(proposal.data.action)) !==
          JSON.stringify(stableValue(action))
        ) {
          throw new Error(
            "WorkflowRuntime scoped decision does not match its durable action proposal",
          );
        }
      } else {
        await validateWorkflowDecisionScope(runRoot, pkg, state, action);
      }
    }
    return action;
  }
  if (action || state.pending) {
    throw new Error("WorkflowRuntime non-waiting Run has a pending action");
  }
  if (state.status === "completed" && state.currentStep !== null) {
    throw new Error("WorkflowRuntime completed Run has a current step");
  }
  if (
    state.status === "running" &&
    (state.currentStep === null ||
      !Object.values(identity.nodeToStep).includes(state.currentStep))
  ) {
    throw new Error(
      "WorkflowRuntime current Node is not in the compiled route",
    );
  }
  return null;
}
