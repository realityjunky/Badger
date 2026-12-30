import { atomicWriteContainedText } from "../engine/contained-atomic-write.js";
import type { ManualRunResult } from "../engine/manual-run.js";
import { normalizeWorkflowRelativePath } from "../engine/project-config.js";
import {
  ensureProtectedProjectDirectory,
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from "../engine/protected-project-path.js";
import { RaceSafeReadError } from "../engine/race-safe-read.js";
import { readTrajectory } from "../engine/run-store.js";
import type {
  EngineAction,
  EvalResult,
  RunState,
  TrajectoryEvent,
  WorkflowVisitState,
} from "../engine/types.js";
import { readSkillSnapshot } from "../skill-runtime/snapshot.js";
import type { WorkflowArtifactReceipt, WorkflowProtocol } from "../types.js";
import { stableValue } from "../util.js";
import { workflowReceiptOutputs } from "./artifact-receipts.js";
import { currentWorkflowArtifactVersions } from "./artifacts.js";
import { createCompletionPlan } from "./completion.js";
import {
  parseWorkflowFinalizationState,
  readWorkflowFinalizationTransaction,
} from "./finalization.js";
import {
  actionAvailableFinding,
  boundWorkflowFindings,
  decisionRequiredFinding,
  evaluationWarningFinding,
  findingFromBlocker,
  legacyBlockersFromFindings,
  MAX_WORKFLOW_FINDINGS,
  parseWorkflowFinding,
  parseWorkflowFindingSummary,
  snapshotIncompleteFinding,
  type WorkflowFinding,
  type WorkflowFindingSummary,
} from "./findings.js";
import {
  type ResolvedWorkflowRunLocation,
  resolveWorkflowRunLocation,
} from "./location.js";
import {
  boundWorkflowRunSnapshot,
  WORKFLOW_RUN_SNAPSHOT_BOUNDS,
} from "./report-bounds.js";
import {
  readWorkflowContentSnapshot,
  workflowContentSnapshotFindings,
} from "./snapshots.js";
import { readWorkflowTransitionJournal } from "./transition-journal.js";
import type {
  WorkflowContinuation,
  WorkflowExecutionIdentity,
  WorkflowRunRegistryEntry,
  WorkflowRunReport,
  WorkflowRunTarget,
  WorkflowStateProjection,
  WorkflowStateProjectionStatus,
} from "./types.js";
import { supersededWorkflowAttempts } from "./upstream-return.js";
import { promises as fs } from "node:fs";
import path from "node:path";

import { previewWorkflowFinalization } from "./finalization-flow.js";
import { eligibleDecisionAction } from "./gate.js";
import {
  usesWorkflowContentSnapshots,
  usesWorkflowFinalization,
  withStructuredRuntimeErrors,
} from "./run-lock-flow.js";
import {
  continuationFromVerifiedRun,
  pendingRecoveryContinuation,
  verifyStoredPackage,
  verifyStoredRun,
} from "./run-verification.js";
import { currentNode, durabilityReadOptions, isRecord } from "./shared.js";
import { repairFindings } from "./submission.js";

export function redactVisitEvidence(
  visits: readonly WorkflowVisitState[],
): WorkflowVisitState[] {
  return visits.map((visit) => ({
    ...visit,
    outcomes: visit.outcomes.map((outcome) => {
      const redacted = { ...outcome };
      delete redacted.evidence;
      return redacted;
    }),
  }));
}

const MAX_PROJECTED_LEDGER_ENTRIES =
  WORKFLOW_RUN_SNAPSHOT_BOUNDS.maxListEntries;

export function boundProjectedLedger<T>(values: readonly T[]): T[] {
  return structuredClone(values.slice(-MAX_PROJECTED_LEDGER_ENTRIES)) as T[];
}

export function boundedRepairEpisode(
  value: WorkflowContinuation["repair"],
): WorkflowContinuation["repair"] {
  if (!value) return undefined;
  return {
    ...structuredClone(value),
    history: boundProjectedLedger(value.history),
  };
}

export function boundedContinuation(
  value: WorkflowContinuation,
): WorkflowContinuation {
  const parsedFindings = (value.findings ?? []).map(parseWorkflowFinding);
  const parsedSummary = value.findingSummary
    ? parseWorkflowFindingSummary(value.findingSummary)
    : undefined;
  if (
    parsedSummary &&
    (parsedFindings.length > MAX_WORKFLOW_FINDINGS ||
      parsedSummary.returned !== parsedFindings.length ||
      parsedSummary.omitted !== parsedSummary.total - parsedFindings.length)
  ) {
    throw new Error("Workflow finding summary does not match findings");
  }
  if (parsedSummary) {
    const normalizedFindings = boundWorkflowFindings(parsedFindings).findings;
    if (
      JSON.stringify(stableValue(normalizedFindings)) !==
        JSON.stringify(stableValue(parsedFindings)) ||
      new TextEncoder().encode(JSON.stringify(parsedFindings)).byteLength !==
        parsedSummary.encodedBytes
    ) {
      throw new Error("Workflow findings are not canonically ordered");
    }
  }
  const projected = parsedSummary
    ? {
        findings: structuredClone(parsedFindings),
        summary: structuredClone(parsedSummary),
      }
    : boundWorkflowFindings(
        value.blockers.length > 0
          ? value.blockers.map((blocker) => findingFromBlocker(blocker))
          : value.pendingAction
            ? [
                value.pendingAction.type === "ask_user"
                  ? decisionRequiredFinding(value.pendingAction.id)
                  : actionAvailableFinding(
                      value.pendingAction.id,
                      (value.pendingAction.retryOrdinal ?? 0) > 0,
                    ),
              ]
            : [],
      );
  const finalization = value.finalization
    ? parseWorkflowFinalizationState(
        value.finalization,
        value.execution.durabilityProfile,
      )
    : undefined;
  const disposition = value.disposition;
  return {
    ...structuredClone(value),
    decisionReceipts: boundProjectedLedger(value.decisionReceipts),
    cycles: boundProjectedLedger(value.cycles),
    visits: boundProjectedLedger(value.visits),
    artifactVersions: boundProjectedLedger(value.artifactVersions),
    artifactSelections: boundProjectedLedger(value.artifactSelections),
    findings: projected.findings,
    findingSummary: projected.summary,
    requiresUserDecision: projected.findings.some(
      (finding) => finding.requiresUserDecision,
    ),
    blockers: legacyBlockersFromFindings(disposition, projected.findings),
    ...(value.repair ? { repair: boundedRepairEpisode(value.repair) } : {}),
    ...(finalization ? { finalization } : {}),
  };
}

export function emptyFindingSummary(): WorkflowFindingSummary {
  return boundWorkflowFindings([]).summary;
}

export function terminalEvaluationResults(
  trajectory: readonly TrajectoryEvent[],
): EvalResult[] {
  const latest = new Map<string, EvalResult>();
  for (const event of trajectory) {
    if (event.type !== "eval_completed" || !Array.isArray(event.data.results)) {
      continue;
    }
    for (const result of event.data.results) {
      if (!isRecord(result)) continue;
      if (
        typeof result.evalId !== "string" ||
        typeof result.passed !== "boolean" ||
        typeof result.evidence !== "string"
      ) {
        continue;
      }
      latest.set(result.evalId, {
        evalId: result.evalId,
        passed: result.passed,
        evidence: result.evidence,
      });
    }
  }
  return [...latest.values()];
}

function findingsForContinuation(
  disposition: WorkflowContinuation["disposition"],
  reason: string | undefined,
  action: EngineAction | null,
  evals: readonly { evalId: string; passed: boolean; evidence: string }[] = [],
  retry = false,
): { findings: WorkflowFinding[]; summary: WorkflowFindingSummary } {
  const raw = [
    ...(reason && disposition !== "done"
      ? [
          findingFromBlocker(reason, {
            actionId: action?.id,
            nodeId: action?.stepId,
          }),
        ]
      : action
        ? [
            action.type === "ask_user"
              ? decisionRequiredFinding(action.id)
              : actionAvailableFinding(
                  action.id,
                  retry || (action.retryOrdinal ?? 0) > 0,
                ),
          ]
        : []),
    ...(disposition === "done"
      ? evals
          .filter((evaluation) => !evaluation.passed)
          .map((evaluation) =>
            evaluationWarningFinding(evaluation.evalId, evaluation.evidence),
          )
      : []),
  ];
  return boundWorkflowFindings(raw);
}

function contentSnapshotFindings(state: RunState): WorkflowFinding[] {
  const incomplete = (state.workflowRuntime?.contentSnapshots ?? []).some(
    (snapshot) => !snapshot.complete,
  );
  return incomplete
    ? [
        snapshotIncompleteFinding(
          "Workflow content snapshot is incomplete and cannot satisfy a complete-scope requirement.",
        ),
      ]
    : [];
}

export function completionPlan(
  protocol: WorkflowProtocol,
  nodeId: string | null,
) {
  const node = protocol.nodes.find((node) => node.id === nodeId);
  if (!node) return null;
  const plan = createCompletionPlan(node);
  return {
    ...plan,
    outputSchemas: plan.outputSchemas.map((id) =>
      structuredClone(
        protocol.outputSchemas.find((schema) => schema.id === id)!,
      ),
    ),
  };
}

export async function continuation(
  result: ManualRunResult,
  identity: WorkflowExecutionIdentity,
  context: {
    package: Awaited<ReturnType<typeof readSkillSnapshot>>;
    runRoot: string;
  },
): Promise<WorkflowContinuation> {
  const runtimeState = result.state.workflowRuntime;
  if (result.action?.type === "ask_user") {
    const action = await eligibleDecisionAction(
      context.runRoot,
      context.package.runtime!.protocol,
      result.state,
      identity,
      result.action,
    );
    result = action
      ? { ...result, action }
      : {
          ...result,
          action: null,
          reason:
            "No current decision choices satisfy their eligibility requirements",
        };
  }
  const currentAttempt = runtimeState?.currentAttempt ?? null;
  const disposition = result.action
    ? result.action.type === "ask_user"
      ? "await-user"
      : "continue"
    : result.state.status === "completed"
      ? "done"
      : "blocked";
  const projected = findingsForContinuation(
    disposition,
    result.reason,
    result.action,
    result.evals,
    result.action
      ? (result.action.retryOrdinal ??
          result.state.retries[result.action.attemptId ?? result.action.id] ??
          0) > 0
      : false,
  );
  const withSnapshots = boundWorkflowFindings([
    ...projected.findings,
    ...contentSnapshotFindings(result.state),
  ]);
  const withRepair = boundWorkflowFindings([
    ...withSnapshots.findings,
    ...repairFindings(result.state),
  ]);
  return {
    disposition,
    runId: result.state.runId,
    ...(runtimeState?.phaseStart
      ? {
          phaseEntry: {
            entryPointId: runtimeState.phaseStart.entryPointId,
            previewHash: runtimeState.phaseStart.previewHash,
            count: runtimeState.phaseStart.sources.length,
          },
        }
      : {}),
    revision: runtimeState?.revision ?? 0,
    currentNode: currentNode(result.state, identity, result.action),
    cycleId: runtimeState?.currentCycle?.id ?? currentAttempt?.cycleId ?? null,
    attemptId: currentAttempt?.id ?? null,
    visitOrdinal: currentAttempt?.visitOrdinal ?? null,
    retryOrdinal: currentAttempt?.retryOrdinal ?? null,
    pendingAction: result.action,
    completion: completionPlan(
      context.package.runtime!.protocol,
      result.state.status === "completed"
        ? null
        : currentNode(result.state, identity, result.action),
    ),
    receiptOutputs: workflowReceiptOutputs(
      context.package.runtime!.protocol,
      result.state.status === "completed"
        ? null
        : currentNode(result.state, identity, result.action),
      context.runRoot,
      runtimeState?.externalRoots,
    ),
    execution: structuredClone(identity),
    decisionReceipts: boundProjectedLedger(
      runtimeState?.decisionReceipts.filter(
        (receipt) =>
          receipt.upstreamReturn ||
          !supersededWorkflowAttempts(runtimeState).has(receipt.attemptId),
      ) ?? [],
    ),
    verificationReceipts: boundProjectedLedger(
      runtimeState?.verificationReceipts ?? [],
    ),
    cycles: boundProjectedLedger(runtimeState?.cycles ?? []),
    visits:
      result.action?.type === "ask_user"
        ? boundProjectedLedger(redactVisitEvidence(runtimeState?.visits ?? []))
        : boundProjectedLedger(runtimeState?.visits ?? []),
    artifactVersions: boundProjectedLedger(
      runtimeState?.artifactVersions ?? [],
    ),
    artifactSelections: boundProjectedLedger(
      runtimeState?.artifactSelections ?? [],
    ),
    contentSnapshots: boundProjectedLedger(
      runtimeState?.contentSnapshots ?? [],
    ),
    currentArtifactVersions: currentWorkflowArtifactVersions(runtimeState),
    findings: withRepair.findings,
    findingSummary: withRepair.summary,
    requiresUserDecision: withRepair.findings.some(
      (finding) => finding.requiresUserDecision,
    ),
    blockers: legacyBlockersFromFindings(disposition, withRepair.findings),
    ...(runtimeState?.repairEpisode
      ? { repair: boundedRepairEpisode(runtimeState.repairEpisode) }
      : {}),
    ...(runtimeState?.finalization
      ? { finalization: structuredClone(runtimeState.finalization) }
      : {}),
  };
}

const LEGACY_STATE_MAX_BYTES = 256 * 1024;

function projectionStatus(
  state: RunState,
  pending: EngineAction | null,
  maxRetriesPerAction: number,
): Exclude<WorkflowStateProjectionStatus, "not-started"> {
  const retriesExhausted = Object.values(state.retries).some(
    (count) => count > maxRetriesPerAction,
  );
  return state.status === "failed" || (!pending && retriesExhausted)
    ? "blocked"
    : state.status;
}

/** The outcomes a Run's trajectory records, in order, by Node. */
async function projectedOutcomes(
  location: ResolvedWorkflowRunLocation,
  state: RunState,
  identity: WorkflowExecutionIdentity,
): Promise<
  Pick<
    WorkflowStateProjection,
    "completedNodes" | "evidence" | "history" | "historySummary"
  > & {
    trajectory: Awaited<ReturnType<typeof readTrajectory>>;
  }
> {
  const nodeByStep = new Map(
    Object.entries(identity.nodeToStep).map(([nodeId, stepId]) => [
      stepId,
      nodeId,
    ]),
  );
  const completedNodes: string[] = [];
  const evidence: Record<string, Record<string, unknown>> = {};
  const history: WorkflowStateProjection["history"] = [];
  const trajectory = await readTrajectory(
    location.runRoot,
    state.trajectoryRef,
    durabilityReadOptions(state, "trajectoryBytes"),
  );

  for (const event of trajectory) {
    if (event.type !== "action_completed") continue;
    if (!isRecord(event.data.action) || !isRecord(event.data.outcome)) continue;
    const stepId = event.data.action.stepId;
    const node =
      typeof stepId === "string" ? nodeByStep.get(stepId) : undefined;
    const outcomeStatus = event.data.outcome.status;
    if (
      !node ||
      (outcomeStatus !== "succeeded" && outcomeStatus !== "failed")
    ) {
      continue;
    }
    history.push({
      event: "outcome-recorded",
      node,
      status: outcomeStatus,
      at: event.timestamp,
    });
    if (
      outcomeStatus !== "succeeded" ||
      (typeof event.data.action.attemptId === "string" &&
        supersededWorkflowAttempts(state.workflowRuntime).has(
          event.data.action.attemptId,
        ))
    )
      continue;
    if (!completedNodes.includes(node)) completedNodes.push(node);
    const outcomeEvidence = event.data.outcome.evidence;
    evidence[node] = isRecord(outcomeEvidence)
      ? structuredClone(outcomeEvidence)
      : {};
  }
  const recentHistory = boundProjectedLedger(history);
  return {
    trajectory,
    completedNodes,
    evidence,
    history: recentHistory,
    historySummary: {
      total: history.length,
      returned: recentHistory.length,
      omitted: history.length - recentHistory.length,
    },
  };
}

/**
 * While a transition, checkpoint recovery, or finalization transaction is
 * pending, the projection reports the blocked continuation `inspect` returns.
 */
async function recoveryStateProjection(
  location: ResolvedWorkflowRunLocation,
  state: RunState,
  recovery: WorkflowContinuation,
): Promise<WorkflowStateProjection> {
  const protocol = (await verifyStoredPackage(location.runRoot, state)).package
    .runtime!.protocol;
  const { completedNodes, evidence, history, historySummary } =
    await projectedOutcomes(location, state, recovery.execution);
  const { disposition: _disposition, ...continuation } = recovery;
  return {
    schemaVersion: 1,
    workflow: protocol.name,
    statePath: protocol.state.statePath,
    status: "blocked",
    ...continuation,
    completedNodes,
    evidence: recovery.pendingAction?.type === "ask_user" ? {} : evidence,
    history,
    historySummary,
    artifactReceipts: projectedArtifactReceipts(state),
  };
}

/** Receipt evidence was issued by Completion for these producing Attempts. */
function projectedArtifactReceipts(state: RunState): WorkflowArtifactReceipt[] {
  const receipts: WorkflowArtifactReceipt[] = [];
  for (const visit of state.workflowRuntime?.visits ?? []) {
    for (const outcome of visit.outcomes) {
      const values = outcome.evidence?.artifactReceipts;
      if (Array.isArray(values))
        receipts.push(
          ...(structuredClone(values) as WorkflowArtifactReceipt[]),
        );
    }
  }
  return receipts.slice(-MAX_PROJECTED_LEDGER_ENTRIES);
}

export async function projectWorkflowState(
  target: WorkflowRunTarget,
): Promise<WorkflowStateProjection | null> {
  const location = resolveWorkflowRunLocation(target);
  const state = await location.readState();
  if (!state) return null;
  const recovery = await pendingRecoveryContinuation(location);
  if (recovery === undefined) return null;
  if (recovery) return recoveryStateProjection(location, state, recovery);

  const verified = await verifyStoredRun(location);
  const { trajectory, completedNodes, evidence, history, historySummary } =
    await projectedOutcomes(location, state, verified.identity);
  const protocol = verified.package.runtime!.protocol;
  verified.pending = await eligibleDecisionAction(
    location.runRoot,
    protocol,
    state,
    verified.identity,
    verified.pending,
  );
  const runtimeState = state.workflowRuntime;
  const currentAttempt = runtimeState?.currentAttempt ?? null;
  const status = projectionStatus(
    state,
    verified.pending,
    verified.package.guardrails.maxRetriesPerAction,
  );
  const exhaustedAction = Object.entries(state.retries).find(
    ([, count]) => count > verified.package.guardrails.maxRetriesPerAction,
  )?.[0];
  const projectedBaseFindings =
    status === "blocked"
      ? boundWorkflowFindings([
          findingFromBlocker(
            exhaustedAction
              ? `Retry budget exhausted for action: ${exhaustedAction}`
              : `Run is ${state.status}`,
            { actionId: exhaustedAction },
          ),
        ])
      : verified.pending
        ? findingsForContinuation(
            verified.pending.type === "ask_user" ? "await-user" : "continue",
            undefined,
            verified.pending,
            [],
            (verified.pending.retryOrdinal ??
              state.retries[
                verified.pending.attemptId ?? verified.pending.id
              ] ??
              0) > 0,
          )
        : findingsForContinuation(
            status === "completed" ? "done" : "blocked",
            status === "running" ? "Run has no pending action" : undefined,
            null,
            status === "completed" ? terminalEvaluationResults(trajectory) : [],
          );
  const snapshotFindings: WorkflowFinding[] = [];
  const snapshotPolicy = verified.identity.durabilityProfile?.snapshotPolicy;
  if (
    usesWorkflowContentSnapshots(verified.identity.durabilityProfile) &&
    snapshotPolicy
  ) {
    for (const reference of runtimeState?.contentSnapshots ?? []) {
      const snapshot = await readWorkflowContentSnapshot(
        location.runRoot,
        reference.hash,
        snapshotPolicy.limits.maxManifestBytes,
      );
      if (snapshot) {
        snapshotFindings.push(...workflowContentSnapshotFindings(snapshot));
      }
    }
  }
  const projectedFindings = boundWorkflowFindings([
    ...projectedBaseFindings.findings,
    ...snapshotFindings,
    ...repairFindings(state),
  ]);
  return {
    schemaVersion: 1,
    workflow: protocol.name,
    statePath: protocol.state.statePath,
    status,
    runId: state.runId,
    revision: runtimeState?.revision ?? 0,
    currentNode: currentNode(state, verified.identity, verified.pending),
    cycleId: runtimeState?.currentCycle?.id ?? currentAttempt?.cycleId ?? null,
    attemptId: currentAttempt?.id ?? null,
    visitOrdinal: currentAttempt?.visitOrdinal ?? null,
    retryOrdinal: currentAttempt?.retryOrdinal ?? null,
    completedNodes,
    evidence: verified.pending?.type === "ask_user" ? {} : evidence,
    history,
    historySummary,
    pendingAction: verified.pending,
    artifactReceipts: projectedArtifactReceipts(state),
    receiptOutputs: workflowReceiptOutputs(
      protocol,
      status === "completed"
        ? null
        : currentNode(state, verified.identity, verified.pending),
      location.runRoot,
      runtimeState?.externalRoots,
    ),
    execution: structuredClone(verified.identity),
    decisionReceipts: boundProjectedLedger(
      runtimeState?.decisionReceipts ?? [],
    ),
    verificationReceipts: boundProjectedLedger(
      runtimeState?.verificationReceipts ?? [],
    ),
    visits:
      verified.pending?.type === "ask_user"
        ? boundProjectedLedger(redactVisitEvidence(runtimeState?.visits ?? []))
        : boundProjectedLedger(runtimeState?.visits ?? []),
    cycles: boundProjectedLedger(runtimeState?.cycles ?? []),
    artifactVersions: boundProjectedLedger(
      runtimeState?.artifactVersions ?? [],
    ),
    artifactSelections: boundProjectedLedger(
      runtimeState?.artifactSelections ?? [],
    ),
    contentSnapshots: boundProjectedLedger(
      runtimeState?.contentSnapshots ?? [],
    ),
    currentArtifactVersions: currentWorkflowArtifactVersions(runtimeState),
    findings: projectedFindings.findings,
    findingSummary: projectedFindings.summary,
    requiresUserDecision: projectedFindings.findings.some(
      (finding) => finding.requiresUserDecision,
    ),
    blockers: legacyBlockersFromFindings(
      status === "completed"
        ? "done"
        : verified.pending?.type === "ask_user"
          ? "await-user"
          : verified.pending
            ? "continue"
            : "blocked",
      projectedFindings.findings,
    ),
    ...(runtimeState?.repairEpisode
      ? { repair: boundedRepairEpisode(runtimeState.repairEpisode) }
      : {}),
    ...(runtimeState?.finalization
      ? { finalization: structuredClone(runtimeState.finalization) }
      : {}),
  };
}

export async function listWorkflowRuns(
  projectRoot: string,
): Promise<WorkflowRunRegistryEntry[]> {
  if (typeof projectRoot !== "string" || projectRoot.length === 0) {
    throw new Error(
      "Workflow Run registry project root must be a non-empty string",
    );
  }
  const root = path.resolve(projectRoot);
  const registry = await inspectProtectedProjectPath(root, ".badger/runs", {
    label: "Workflow Run registry",
    expected: "directory",
  });
  if (!registry.exists) return [];
  const entries = await fs.readdir(registry.target, { withFileTypes: true });
  entries.sort((left, right) =>
    left.name < right.name ? -1 : left.name > right.name ? 1 : 0,
  );
  const runs: WorkflowRunRegistryEntry[] = [];
  for (const entry of entries) {
    if (!entry.isDirectory() || entry.isSymbolicLink()) continue;
    const location = {
      kind: "standalone" as const,
      projectRoot: root,
      runId: entry.name,
    };
    let resolved: ResolvedWorkflowRunLocation;
    try {
      resolved = resolveWorkflowRunLocation(location);
    } catch {
      // A directory name that is not a Run id is not a registry entry.
      continue;
    }
    const stored = await resolved.readState();
    if (!stored?.runtimeIdentity) continue;
    const state = await projectWorkflowState(location);
    if (state) {
      runs.push({
        ...state,
        location,
        runRoot: resolved.runRoot,
      });
    }
  }
  return runs;
}

export async function writeWorkflowStateProjection(
  target: WorkflowRunTarget,
  projection: WorkflowStateProjection,
): Promise<void> {
  const projectRoot = resolveWorkflowRunLocation(target).runRoot;
  const label = "Workflow state projection";
  const relativePath = normalizeWorkflowRelativePath(
    projection.statePath,
    `${label} path`,
  );
  const content = JSON.stringify(projection, null, 2) + "\n";
  if (Buffer.byteLength(content, "utf8") > LEGACY_STATE_MAX_BYTES) {
    throw new Error(`${label} exceeds ${LEGACY_STATE_MAX_BYTES} bytes`);
  }

  for (let attempt = 0; attempt < 3; attempt += 1) {
    let inspection = await inspectProtectedProjectPath(
      projectRoot,
      relativePath,
      { label, expected: "file" },
    );
    if (inspection.exists) {
      try {
        const existing = await readProtectedProjectFile(
          projectRoot,
          relativePath,
          LEGACY_STATE_MAX_BYTES,
          { label },
        );
        if (Buffer.from(existing.bytes).equals(Buffer.from(content))) return;
      } catch (error) {
        if (
          !(error instanceof RaceSafeReadError) ||
          error.reason !== "changed" ||
          attempt === 2
        ) {
          throw error;
        }
        continue;
      }
    }

    const parent = path.posix.dirname(relativePath);
    if (parent !== ".") {
      await ensureProtectedProjectDirectory(projectRoot, parent, { label });
      inspection = await inspectProtectedProjectPath(
        projectRoot,
        relativePath,
        {
          label,
          expected: "file",
        },
      );
    }
    await atomicWriteContainedText(inspection.target, content, {
      containedRoot: inspection.projectRoot,
    });
    return;
  }
}

export async function inspectWorkflowRun(
  target: WorkflowRunTarget,
): Promise<WorkflowContinuation | null> {
  return withStructuredRuntimeErrors(async () => {
    const location = resolveWorkflowRunLocation(target);
    const recovery = await pendingRecoveryContinuation(location);
    if (recovery === undefined) return null;
    if (recovery) return recovery;
    return continuationFromVerifiedRun(
      await verifyStoredRun(location),
      location.runRoot,
    );
  });
}

/** A stable committed report for observers; the trajectory remains authoritative. */
export async function readWorkflowRunReport(
  target: WorkflowRunTarget,
  afterSequence = 0,
): Promise<WorkflowRunReport | null> {
  if (!Number.isSafeInteger(afterSequence) || afterSequence < 0)
    throw new Error("Workflow report sequence must be a non-negative integer");
  const location = resolveWorkflowRunLocation(target);
  for (let attempt = 0; attempt < 4; attempt++) {
    try {
      const before = await location.readState();
      if (!before) return null;
      if (await readWorkflowTransitionJournal(location.runRoot))
        throw new Error(
          "Workflow report is unavailable until the pending transition is recovered",
        );
      const projection = (await projectWorkflowState(target))!;
      const continuation = (await inspectWorkflowRun(target))!;
      const profile = before.runtimeIdentity?.durabilityProfile;
      const transaction = usesWorkflowFinalization(profile)
        ? await readWorkflowFinalizationTransaction(location.runRoot, profile!)
        : null;
      if (transaction)
        continuation.finalizationPending = {
          transactionId: transaction.transactionId,
          status: transaction.status,
          planHash: transaction.plan.planHash,
        };
      else if (continuation.pendingAction?.finalization)
        continuation.finalizationPreview =
          await previewWorkflowFinalization(target);
      const events = await readTrajectory(
        location.runRoot,
        before.trajectoryRef,
        durabilityReadOptions(before, "trajectoryBytes"),
      );
      const after = await location.readState();
      if (
        JSON.stringify(before) !== JSON.stringify(after) ||
        projection.revision !== continuation.revision ||
        (await readWorkflowTransitionJournal(location.runRoot))
      )
        continue;
      return {
        ...boundWorkflowRunSnapshot(projection, continuation),
        events: structuredClone(
          events.filter((event) => event.sequence > afterSequence),
        ),
        lastSequence: events.at(-1)?.sequence ?? 0,
      };
    } catch (error) {
      if (
        !(error instanceof RaceSafeReadError) ||
        error.reason !== "changed" ||
        attempt === 3
      )
        throw error;
    }
  }
  throw new Error("Workflow Run changed while reporting; retry the read");
}
