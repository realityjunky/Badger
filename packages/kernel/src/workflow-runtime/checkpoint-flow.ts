import type { FinalizationRecovery } from "../engine/manual-run.js";
import { readOptionalEngineRunText } from "../engine/protected-run-file.js";
import type { EngineAction, RunState } from "../engine/types.js";
import { readSkillSnapshot } from "../skill-runtime/snapshot.js";
import {
  createWorkflowCheckpoint,
  inspectWorkflowCheckpointCandidates,
  readWorkflowCheckpointIndex,
  recoverWorkflowCheckpoint,
  restoreWorkflowCheckpoint,
  verifyWorkflowCheckpointCandidate,
  verifyWorkflowCheckpointHead,
  WORKFLOW_CHECKPOINT_INDEX_PATH,
  type WorkflowCheckpointInspection,
  type WorkflowCheckpointRecoveryJournal,
  type WorkflowCheckpointVerification,
} from "./checkpoints.js";
import {
  assertRuntimeCompatibility,
  type WorkflowRuntimeCompatibilityPolicy,
} from "./compatibility.js";
import {
  boundWorkflowFindings,
  checkpointHistoryAmbiguousFinding,
  checkpointInvalidFinding,
  legacyBlockersFromFindings,
  recoveryRequiredFinding,
  type WorkflowFinding,
} from "./findings.js";
import type { ResolvedWorkflowRunLocation } from "./location.js";
import type {
  ResumeWorkflowRunOptions,
  WorkflowContinuation,
  WorkflowExecutionIdentity,
} from "./types.js";

import { continuation } from "./projection.js";
import {
  durabilityProfileForLocation,
  usesWorkflowCheckpoints,
} from "./run-lock-flow.js";
import {
  continuationFromVerifiedRun,
  verifyStoredRun,
} from "./run-verification.js";
import type { VerifiedWorkflowRun } from "./run-verification.js";
import { resumeStoredRun } from "./runtime.js";
import { identityFromState, sameStableValue } from "./shared.js";

export function withAdditionalFindings(
  value: WorkflowContinuation,
  additional: readonly WorkflowFinding[],
  disposition = value.disposition,
): WorkflowContinuation {
  const projected = boundWorkflowFindings([...value.findings, ...additional]);
  return {
    ...value,
    disposition,
    findings: projected.findings,
    findingSummary: projected.summary,
    requiresUserDecision: projected.findings.some(
      (finding) => finding.requiresUserDecision,
    ),
    blockers: legacyBlockersFromFindings(disposition, projected.findings),
  };
}

function checkpointFindings(
  inspections: readonly WorkflowCheckpointInspection[],
  severity: "warning" | "error",
): WorkflowFinding[] {
  return inspections
    .filter((inspection) => inspection.error !== undefined)
    .map((inspection) =>
      checkpointInvalidFinding(
        `Workflow checkpoint revision ${inspection.entry.revision} is invalid: ${inspection.error}`,
        `.badger/checkpoints/manifests/${inspection.entry.manifestHash}.json`,
        severity,
      ),
    );
}

function checkpointIndexFinding(
  error: unknown,
  severity: "warning" | "error",
): WorkflowFinding {
  return checkpointInvalidFinding(
    `Workflow checkpoint index is invalid: ${
      error instanceof Error ? error.message : String(error)
    }`,
    ".badger/checkpoints/index.json",
    severity,
  );
}

export async function checkpointRecoveryRequiredContinuation(
  location: ResolvedWorkflowRunLocation,
  journal: WorkflowCheckpointRecoveryJournal,
): Promise<WorkflowContinuation> {
  let base: WorkflowContinuation;
  let verified: VerifiedWorkflowRun | undefined;
  try {
    verified = await verifyStoredRun(location);
    base = await continuationFromVerifiedRun(verified, location.runRoot);
  } catch (error) {
    const profile = journal.execution.durabilityProfile;
    if (!profile) throw error;
    const index = await readWorkflowCheckpointIndex(location.runRoot, profile);
    const entry = index?.records.find(
      (candidate) => candidate.recordHash === journal.checkpointRecordHash,
    );
    if (!entry) throw error;
    const candidate = await verifyWorkflowCheckpointCandidate(
      location.runRoot,
      profile,
      entry,
    );
    base = await continuation(
      { state: candidate.state, action: candidate.pending, evals: [] },
      candidate.identity,
      { package: candidate.package, runRoot: location.runRoot },
    );
  }
  return withAdditionalFindings(
    base,
    [
      recoveryRequiredFinding(
        base.revision,
        base.pendingAction?.id ?? null,
        ".badger/checkpoint-recovery-journal.json",
      ),
    ],
    "blocked",
  );
}

export async function persistWorkflowCheckpoint(
  location: ResolvedWorkflowRunLocation,
  state: RunState,
  pending: EngineAction | null,
  pkg: Awaited<ReturnType<typeof readSkillSnapshot>>,
): Promise<void> {
  const profile = state.runtimeIdentity?.durabilityProfile;
  if (!usesWorkflowCheckpoints(profile)) return;
  await createWorkflowCheckpoint({
    runRoot: location.runRoot,
    state,
    pending,
    identity: identityFromState(state),
    package: pkg,
    profile: profile!,
  });
}

class WorkflowCheckpointRecoveryBlockedError extends Error {
  readonly findings: WorkflowFinding[];
  readonly finding: WorkflowFinding;

  constructor(findings: readonly WorkflowFinding[]) {
    const projected = boundWorkflowFindings(findings).findings;
    const finding = projected[0];
    super(finding?.message ?? "Workflow checkpoint recovery is blocked");
    this.name = "WorkflowCheckpointRecoveryBlockedError";
    this.findings = projected;
    this.finding =
      finding ??
      checkpointInvalidFinding(
        "Workflow checkpoint recovery is blocked.",
        WORKFLOW_CHECKPOINT_INDEX_PATH,
      );
  }
}

export class WorkflowCheckpointRecoveryPendingError extends Error {
  readonly finding: WorkflowFinding;

  constructor() {
    const finding = recoveryRequiredFinding(
      undefined,
      undefined,
      ".badger/checkpoint-recovery-journal.json",
    );
    super(finding.message);
    this.name = "WorkflowCheckpointRecoveryPendingError";
    this.finding = finding;
  }
}

async function checkpointBlockedContinuation(
  location: ResolvedWorkflowRunLocation,
  findings: readonly WorkflowFinding[],
  fallback?: WorkflowCheckpointVerification,
): Promise<WorkflowContinuation> {
  try {
    const verified = await verifyStoredRun(location);
    return withAdditionalFindings(
      await continuationFromVerifiedRun(verified, location.runRoot),
      findings,
      "blocked",
    );
  } catch (error) {
    if (!fallback) throw error;
    return withAdditionalFindings(
      await continuation(
        { state: fallback.state, action: fallback.pending, evals: [] },
        fallback.identity,
        { package: fallback.package, runRoot: location.runRoot },
      ),
      findings,
      "blocked",
    );
  }
}

function throwCheckpointRecoveryBlocked(
  findings: readonly WorkflowFinding[],
): never {
  throw new WorkflowCheckpointRecoveryBlockedError(findings);
}

export async function recoverCheckpointAwareRun(
  location: ResolvedWorkflowRunLocation,
  options: ResumeWorkflowRunOptions & {
    finalizationRecovery?: FinalizationRecovery;
    compatibilityPolicy?: WorkflowRuntimeCompatibilityPolicy;
  },
  forceCheckpoint: boolean,
): Promise<WorkflowContinuation> {
  const profile = await durabilityProfileForLocation(location, {
    mutation: true,
    policy: options.compatibilityPolicy,
  });
  if (!profile || !usesWorkflowCheckpoints(profile)) {
    return resumeStoredRun(location, options, forceCheckpoint);
  }
  const checkpointRecovery = await recoverWorkflowCheckpoint(
    location.runRoot,
    profile,
  );
  if (checkpointRecovery.status === "blocked") {
    return checkpointBlockedContinuation(location, [
      checkpointHistoryAmbiguousFinding(
        `Workflow checkpoint restoration has ambiguous records: ${checkpointRecovery.unknownPaths?.join(", ") ?? "unknown"}.`,
        checkpointRecovery.unknownPaths?.[0],
      ),
    ]);
  }
  const checkpointChanged =
    forceCheckpoint || checkpointRecovery.status === "recovered";
  let persistedState: RunState | null = null;
  let persistedExecution: WorkflowExecutionIdentity | undefined;
  try {
    persistedState = await location.readState();
    if (persistedState?.runtimeIdentity) {
      persistedExecution = identityFromState(persistedState);
    }
  } catch {
    persistedState = null;
  }
  let verified: VerifiedWorkflowRun | undefined;
  let headError: unknown;
  let headVerified = false;
  try {
    verified = await verifyStoredRun(location);
  } catch (error) {
    headError = error;
  }
  if (verified) {
    try {
      await verifyWorkflowCheckpointHead({
        runRoot: location.runRoot,
        state: verified.state,
        pending: verified.pending,
        identity: verified.identity,
        package: verified.package,
        profile,
      });
      headVerified = true;
    } catch (error) {
      headError = error;
    }
  }

  let inspections: WorkflowCheckpointInspection[] = [];
  let auditFindings: WorkflowFinding[] = [];
  let checkpointIndexReadable = true;
  try {
    inspections = await inspectWorkflowCheckpointCandidates(
      location.runRoot,
      profile,
      verified
        ? {
            expectedRunId: verified.state.runId,
            expectedExecution: verified.identity,
          }
        : persistedState
          ? {
              expectedRunId: persistedState.runId,
              ...(persistedExecution
                ? { expectedExecution: persistedExecution }
                : {}),
            }
          : location.runId
            ? { expectedRunId: location.runId }
            : {},
    );
    auditFindings = checkpointFindings(inspections, "warning");
  } catch (error) {
    checkpointIndexReadable = false;
    auditFindings = [checkpointIndexFinding(error, "warning")];
  }

  const verifiedCandidates = inspections
    .filter(
      (
        inspection,
      ): inspection is WorkflowCheckpointInspection & {
        verification: WorkflowCheckpointVerification;
      } => inspection.verification !== undefined,
    )
    .sort(
      (left, right) =>
        right.verification.manifest.revision -
          left.verification.manifest.revision ||
        left.entry.recordHash.localeCompare(right.entry.recordHash),
    );

  if (verified) {
    if (headError && headVerified === false) {
      return checkpointBlockedContinuation(location, [
        checkpointInvalidFinding(
          `Workflow checkpoint authoritative-head verification failed: ${
            headError instanceof Error ? headError.message : String(headError)
          }`,
          ".badger/checkpoints/index.json",
        ),
        ...auditFindings,
      ]);
    }
    const currentRevision = verified.state.workflowRuntime?.revision ?? 0;
    const newerCheckpoint = verifiedCandidates.find(
      (inspection) =>
        inspection.verification.manifest.revision > currentRevision,
    );
    if (newerCheckpoint) {
      return checkpointBlockedContinuation(location, [
        checkpointHistoryAmbiguousFinding(
          `Workflow checkpoint revision ${newerCheckpoint.verification.manifest.revision} is newer than the authoritative Run head revision ${currentRevision}; recovery will not rewind or discard accepted history.`,
          ".badger/checkpoints/index.json",
        ),
        ...auditFindings,
      ]);
    }
    const currentTrajectory = await readOptionalEngineRunText(
      location.runRoot,
      verified.state.trajectoryRef,
      profile.bounds.trajectoryBytes,
      "Workflow checkpoint current trajectory",
    );
    const headCheckpoint = inspections.some(
      (inspection) =>
        inspection.verification !== undefined &&
        inspection.verification.manifest.revision ===
          (verified.state.workflowRuntime?.revision ?? 0) &&
        sameStableValue(inspection.verification.state, verified.state) &&
        sameStableValue(inspection.verification.pending, verified.pending) &&
        currentTrajectory === inspection.verification.contents.trajectory,
    );
    const result = await resumeStoredRun(
      location,
      options,
      checkpointChanged ||
        (headVerified && checkpointIndexReadable && !headCheckpoint),
      headVerified,
    );
    return withAdditionalFindings(result, auditFindings);
  }

  const candidates = verifiedCandidates;
  if (candidates.length === 0) {
    throwCheckpointRecoveryBlocked([
      ...auditFindings,
      checkpointInvalidFinding(
        `No completely verified checkpoint can restore the Run: ${
          headError instanceof Error ? headError.message : String(headError)
        }`,
        ".badger/run-state.json",
      ),
    ]);
  }
  const selected = candidates[0].verification;
  assertRuntimeCompatibility(
    selected.identity,
    selected.state.runId,
    options.compatibilityPolicy,
  );
  try {
    const restored = await restoreWorkflowCheckpoint(
      location.runRoot,
      profile,
      selected,
    );
    if (restored.status === "blocked") {
      throw new Error(
        `Workflow checkpoint history is ambiguous: ${restored.unknownPaths?.join(", ") ?? "unknown"}`,
      );
    }
  } catch (error) {
    return checkpointBlockedContinuation(
      location,
      [
        ...auditFindings,
        checkpointHistoryAmbiguousFinding(
          error instanceof Error ? error.message : String(error),
          ".badger/trajectory.jsonl",
        ),
      ],
      selected,
    );
  }
  const recovered = await verifyStoredRun(location);
  await persistWorkflowCheckpoint(
    location,
    recovered.state,
    recovered.pending,
    recovered.package,
  );
  return withAdditionalFindings(
    await continuationFromVerifiedRun(recovered, location.runRoot),
    auditFindings,
  );
}
