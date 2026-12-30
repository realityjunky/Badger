import { RaceSafeReadError } from "../engine/race-safe-read.js";
import { readTrajectory } from "../engine/run-store.js";
import type { WorkflowArtifactMutation } from "../engine/runtime-types.js";
import type { EngineAction, RunState } from "../engine/types.js";
import type {
  WorkflowArtifactReceipt,
  WorkflowDurabilityProfile,
  WorkflowFinalizationDefinition,
  WorkflowFinalizationSubmission,
  WorkflowRepairPendingDecision,
} from "../types.js";
import { sha256, stableValue } from "../util.js";
import {
  choiceEligibilityBlockers,
  workflowApprovalBlockers,
} from "./approval-requirements.js";
import { workflowReceiptOutputs } from "./artifact-receipts.js";
import {
  currentWorkflowArtifactVersions,
  prepareWorkflowArtifactMutation,
  WorkflowArtifactValidationError,
} from "./artifacts.js";
import { readWorkflowCheckpointRecoveryJournal } from "./checkpoints.js";
import {
  createCompletionPlan,
  validateSuccessfulSubmission,
  type WorkflowCompletionValidation,
} from "./completion.js";
import {
  buildWorkflowFinalizationPreview,
  readWorkflowFinalizationTransaction,
} from "./finalization.js";
import {
  boundWorkflowFindings,
  findingFromBlocker,
  legacyBlockersFromFindings,
  repairIterationLimitFinding,
  repairOverrideExhaustedFinding,
  repairStagnationStopFinding,
  repairStagnationWarningFinding,
  type WorkflowFinding,
} from "./findings.js";
import {
  type ResolvedWorkflowRunLocation,
  resolveWorkflowRunLocation,
} from "./location.js";
import { nativeReopenBlocker } from "./native-reopen.js";
import {
  buildWorkflowRepairSignature,
  decideWorkflowRepair,
  isWorkflowRepairAction,
  normalizeWorkflowRepairPolicy,
  type WorkflowRepairFailureFacts,
} from "./repair.js";
import {
  measuredReturnBudget,
  validateReturnTrigger,
} from "./return-evidence.js";
import {
  isRevisionedWorkflowProtocol,
  resolveWorkflowTransition,
  WorkflowRouteResolutionError,
} from "./routing.js";
import {
  hashWorkflowContentSnapshot,
  readWorkflowContentSnapshot,
} from "./snapshots.js";
import { readWorkflowTransitionJournal } from "./transition-journal.js";
import type {
  WorkflowContinuation,
  WorkflowRunTarget,
  WorkflowSubmission,
} from "./types.js";
import { checkpointProtocol, recoveryCheckpoint } from "./upstream-return.js";
import {
  readWorkflowVerificationReceipt,
  workflowVerificationReceiptReference,
} from "./verification-receipts.js";

import { checkpointRecoveryRequiredContinuation } from "./checkpoint-flow.js";
import {
  finalizationRecoveryRequiredContinuation,
  isWorkflowFinalizationAction,
} from "./finalization-flow.js";
import {
  DECISION_SUBMISSION_KEYS,
  eligibleDecisionAction,
  validateDecisionResponse,
  validateScalarRecord,
} from "./gate.js";
import { boundedRepairEpisode, completionPlan } from "./projection.js";
import {
  durabilityProfileForLocation,
  usesWorkflowFinalization,
  withStructuredRuntimeErrors,
} from "./run-lock-flow.js";
import {
  WorkflowRevisionConflictError,
  conflictContinuation,
  continuationFromVerifiedRun,
  recoveryRequiredContinuation,
  throwOnDurableSubmissionConflict,
  verifyStoredRun,
} from "./run-verification.js";
import type { VerifiedWorkflowRun } from "./run-verification.js";
import {
  currentNode,
  durabilityReadOptions,
  isDecisionSubmission,
  isRecord,
  sameExecutionIdentity,
  sameStableValue,
} from "./shared.js";
import {
  normalizedVerificationSubmission,
  verificationMutationForSubmission,
} from "./verification.js";

export function workflowStateWithArtifactMutation(
  state: RunState,
  mutation: WorkflowArtifactMutation | undefined,
): RunState {
  if (!mutation || !state.workflowRuntime) return state;
  return {
    ...state,
    workflowRuntime: {
      ...state.workflowRuntime,
      artifactVersions: [
        ...state.workflowRuntime.artifactVersions,
        ...structuredClone(mutation.versions),
      ],
      artifactSelections: [
        ...state.workflowRuntime.artifactSelections,
        ...structuredClone(mutation.selections),
      ],
    },
  };
}

function validateFinalizationSubmissionShape(
  value: WorkflowFinalizationSubmission,
): void {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error("Workflow finalization submission must be an object");
  }
  const keys = new Set([
    "planHash",
    "decisionId",
    "choiceId",
    "contentSnapshotHash",
    "verificationReceiptIds",
  ]);
  const unknown = Object.keys(value).find((key) => !keys.has(key));
  if (unknown) {
    throw new Error(
      `Workflow finalization submission has unknown field: ${unknown}`,
    );
  }
  for (const [key, entry] of [
    ["planHash", value.planHash],
    ["decisionId", value.decisionId],
  ] as const) {
    if (
      entry !== undefined &&
      (typeof entry !== "string" || entry.length === 0)
    ) {
      throw new Error(
        `Workflow finalization ${key} must be a non-empty string`,
      );
    }
  }
  if (value.planHash !== undefined && !/^[a-f0-9]{64}$/u.test(value.planHash)) {
    throw new Error("Workflow finalization planHash must be a SHA-256 hash");
  }
  if (
    value.choiceId !== undefined &&
    value.choiceId !== "confirm" &&
    value.choiceId !== "cancel"
  ) {
    throw new Error("Workflow finalization choiceId is invalid");
  }
  if (
    value.contentSnapshotHash !== undefined &&
    value.contentSnapshotHash !== null &&
    (typeof value.contentSnapshotHash !== "string" ||
      !/^[a-f0-9]{64}$/u.test(value.contentSnapshotHash))
  ) {
    throw new Error("Workflow finalization contentSnapshotHash is invalid");
  }
  if (value.verificationReceiptIds !== undefined) {
    if (
      !Array.isArray(value.verificationReceiptIds) ||
      value.verificationReceiptIds.length > 256 ||
      value.verificationReceiptIds.some(
        (entry) => typeof entry !== "string" || entry.length === 0,
      )
    ) {
      throw new Error(
        "Workflow finalization verificationReceiptIds are invalid",
      );
    }
    if (
      new Set(value.verificationReceiptIds).size !==
      value.verificationReceiptIds.length
    ) {
      throw new Error(
        "Workflow finalization verificationReceiptIds must not contain duplicates",
      );
    }
  }
}

export function validateSubmission(submission: WorkflowSubmission): void {
  if (!submission || typeof submission !== "object") {
    throw new Error("Submission must be an object");
  }
  normalizedVerificationSubmission(submission);
  if (typeof submission.actionId !== "string" || !submission.actionId) {
    throw new Error("Submission actionId must be a non-empty string");
  }
  if (isDecisionSubmission(submission)) {
    const unknown = Object.keys(submission).find(
      (key) => !DECISION_SUBMISSION_KEYS.has(key),
    );
    if (unknown) {
      throw new Error(`Decision submission has unknown field: ${unknown}`);
    }
    if (
      submission.runId !== undefined &&
      (typeof submission.runId !== "string" || !submission.runId)
    ) {
      throw new Error("Decision runId must be a non-empty string");
    }
    if (!Number.isSafeInteger(submission.revision) || submission.revision < 0) {
      throw new Error("Decision revision must be a non-negative integer");
    }
    if (!submission.nodeId && submission.nodeId !== null) {
      throw new Error("Decision Node id must be a non-empty string or null");
    }
    if (
      submission.cycleId !== null &&
      (typeof submission.cycleId !== "string" || !submission.cycleId)
    ) {
      throw new Error("Decision cycle id must be a string or null");
    }
    if (!submission.attemptId && submission.attemptId !== null) {
      throw new Error("Decision Attempt id must be a non-empty string or null");
    }
    if (!submission.choiceId) {
      throw new Error("Decision choice id must be a non-empty string");
    }
    if (submission.decisionId !== undefined && !submission.decisionId) {
      throw new Error("Decision id must be a non-empty string");
    }
    if (submission.inputs !== undefined) {
      validateScalarRecord(submission.inputs, "Decision inputs");
    }
    if (
      submission.rationale !== undefined &&
      (typeof submission.rationale !== "string" || !submission.rationale)
    ) {
      throw new Error("Decision rationale must be a non-empty string");
    }
    if (submission.evidenceReferences !== undefined) {
      if (
        !Array.isArray(submission.evidenceReferences) ||
        submission.evidenceReferences.some(
          (reference) => typeof reference !== "string" || !reference,
        )
      ) {
        throw new Error("Decision evidence references must be strings");
      }
    }
    if (submission.finalization !== undefined) {
      validateFinalizationSubmissionShape(submission.finalization);
    }
    return;
  }
  if (
    submission.runId !== undefined &&
    (typeof submission.runId !== "string" || !submission.runId)
  ) {
    throw new Error("Submission runId must be a non-empty string");
  }
  if (
    submission.revision !== undefined &&
    (!Number.isSafeInteger(submission.revision) || submission.revision < 0)
  ) {
    throw new Error("Submission revision must be a non-negative integer");
  }
  if (
    submission.nodeId !== undefined &&
    submission.nodeId !== null &&
    (typeof submission.nodeId !== "string" || !submission.nodeId)
  ) {
    throw new Error("Submission nodeId must be a non-empty string or null");
  }
  if (submission.kind !== undefined && submission.kind !== "machine") {
    throw new Error("Machine submission kind is invalid");
  }
  if (submission.scope !== undefined) {
    throw new Error("Decision scope is only valid for decision submissions");
  }
  if (Object.prototype.hasOwnProperty.call(submission, "repair")) {
    throw new Error(
      "Repair decision fields are only valid for decision submissions",
    );
  }
  if (submission.finalization !== undefined) {
    validateFinalizationSubmissionShape(submission.finalization);
  }
  if (
    submission.repairDecision !== undefined ||
    submission.repairFailure !== undefined
  ) {
    throw new Error("Workflow repair outcomes are runtime-generated");
  }
  if (submission.status !== "succeeded" && submission.status !== "failed") {
    throw new Error("Submission status must be succeeded or failed");
  }
  if (typeof submission.summary !== "string" || !submission.summary) {
    throw new Error("Submission summary must be a non-empty string");
  }
  for (const [label, value] of [
    ["Submission artifacts", submission.artifacts],
    ["Submission state", submission.state],
    ["Submission artifact versions", submission.artifactVersions],
  ] as const) {
    if (value === undefined) continue;
    if (!value || typeof value !== "object" || Array.isArray(value)) {
      throw new Error(`${label} must be an object`);
    }
    if (Object.values(value).some((item) => typeof item !== "string")) {
      throw new Error(`${label} values must be strings`);
    }
  }
  if (submission.evidence !== undefined) {
    if (
      !submission.evidence ||
      typeof submission.evidence !== "object" ||
      Array.isArray(submission.evidence)
    ) {
      throw new Error("Submission evidence must be an object");
    }
    try {
      JSON.stringify(submission.evidence);
    } catch (error) {
      throw new Error("Submission evidence must be JSON-serializable", {
        cause: error,
      });
    }
  }
  if (submission.routing !== undefined) {
    if (
      !submission.routing ||
      typeof submission.routing !== "object" ||
      Array.isArray(submission.routing)
    ) {
      throw new Error("Submission routing must be an object");
    }
    if (
      Object.entries(submission.routing).some(
        ([field, value]) => !field || typeof value !== "string" || !value,
      )
    ) {
      throw new Error("Submission routing must contain non-empty strings");
    }
  }
  if (
    submission.status !== "succeeded" &&
    submission.artifactVersions !== undefined
  ) {
    throw new Error("Failed submissions cannot select artifact versions");
  }
}

export interface PreparedWorkflowSubmission {
  checkpointSpend?: Record<string, number>;
  location: ResolvedWorkflowRunLocation;
  verified: VerifiedWorkflowRun;
  pending: EngineAction;
  node: string | null;
}

export function returnCheckpointFor(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
) {
  if (isDecisionSubmission(submission) || submission.status !== "succeeded")
    return undefined;
  return recoveryCheckpoint(
    prepared.verified.package.runtime!.protocol.nodes.find(
      (node) => node.id === prepared.node,
    ),
    submission.routing,
  );
}

function stringValues(value: unknown): string[] {
  return Array.isArray(value)
    ? value.filter((entry): entry is string => typeof entry === "string")
    : [];
}

function repairFactsForSubmission(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
  mutation: WorkflowArtifactMutation | undefined,
): WorkflowRepairFailureFacts {
  const runtime = prepared.verified.state.workflowRuntime;
  const failedReceipts = [
    ...(runtime?.verificationReceipts ?? []),
    ...(mutation?.verificationReceipts ?? []),
  ]
    .filter((receipt) => receipt.status !== "passed")
    .filter(
      (receipt, index, values) =>
        values.findIndex(
          (candidate) =>
            candidate.requirementId === receipt.requirementId &&
            candidate.status === receipt.status &&
            candidate.scopeHash === receipt.scopeHash,
        ) === index,
    );
  const failedReceiptCoverage = failedReceipts.map(
    (receipt) =>
      `${receipt.requirementId}:${receipt.status}:${receipt.scopeHash}`,
  );
  const evidence = !isDecisionSubmission(submission)
    ? submission.evidence
    : undefined;
  const failedAcceptanceCoverage = [
    ...stringValues(evidence && evidence.failedAcceptanceIds),
    ...stringValues(evidence && evidence.failedCheckIds),
    ...stringValues(evidence && evidence.failedAcceptanceCoverage),
  ];
  const findingCodes = [
    ...failedReceipts.map(() => "verification-receipt-failed"),
    ...stringValues(evidence && evidence.findingCodes),
  ];
  if (findingCodes.length === 0) findingCodes.push("action-failed");
  if (failedAcceptanceCoverage.length === 0 && failedReceipts.length === 0) {
    failedAcceptanceCoverage.push(
      `node:${prepared.node ?? prepared.pending.stepId}`,
    );
  }
  const scopeIdentities = [
    ...failedReceipts.map((receipt) => receipt.scopeHash),
    ...stringValues(evidence && evidence.scopeIdentities),
    ...stringValues(evidence && evidence.scopeHashes),
    ...(typeof evidence?.scopeHash === "string" ? [evidence.scopeHash] : []),
  ];
  const snapshotIdentities = [
    ...(runtime?.contentSnapshots ?? []).map((snapshot) => snapshot.hash),
    ...failedReceipts
      .map((receipt) => receipt.contentSnapshotHash)
      .filter((hash): hash is string => hash !== null),
    ...stringValues(evidence && evidence.snapshotIdentities),
    ...stringValues(evidence && evidence.snapshotHashes),
    ...(typeof evidence?.snapshotHash === "string"
      ? [evidence.snapshotHash]
      : []),
  ];
  const artifactIdentities = [
    ...(runtime?.artifactVersions ?? []).map(
      (version) => `${version.artifactId}:${version.id}:${version.contentHash}`,
    ),
    ...(mutation?.versions ?? []).map(
      (version) => `${version.artifactId}:${version.id}:${version.contentHash}`,
    ),
    ...stringValues(evidence && evidence.artifactIdentities),
    ...stringValues(evidence && evidence.artifactHashes),
    ...(typeof evidence?.artifactHash === "string"
      ? [evidence.artifactHash]
      : []),
  ];
  return {
    protocolHash: prepared.verified.identity.protocolHash,
    execution: prepared.verified.identity,
    actionId: prepared.pending.id,
    attemptId: runtime?.currentAttempt?.id ?? null,
    nodeId: prepared.node,
    cycleId: runtime?.currentAttempt?.cycleId ?? null,
    visitOrdinal: runtime?.currentAttempt?.visitOrdinal ?? null,
    findingCodes,
    failedReceiptCoverage,
    failedAcceptanceCoverage,
    scopeIdentities,
    snapshotIdentities,
    artifactIdentities,
  };
}

export function repairFailureForSubmission(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
  mutation: WorkflowArtifactMutation | undefined,
):
  | {
      signature: ReturnType<typeof buildWorkflowRepairSignature>;
      disposition: "continue" | "warning" | "manual-stop" | "hard-stop";
      reasonCode: string;
      consecutiveFailures: number;
      totalFailures: number;
      remainingFailures: number;
      overrideAccepted: boolean;
      automaticRepair?: NonNullable<
        ReturnType<typeof decideWorkflowRepair>["automaticRepair"]
      >;
      pendingDecision?: WorkflowRepairPendingDecision;
    }
  | undefined {
  if (
    isDecisionSubmission(submission) ||
    submission.status !== "failed" ||
    !prepared.node
  ) {
    return undefined;
  }
  const profile = prepared.verified.identity.durabilityProfile;
  if (
    !profile?.capabilities.includes("repair-policy") ||
    !profile.repairPolicy
  ) {
    return undefined;
  }
  const facts = repairFactsForSubmission(prepared, submission, mutation);
  const decision = decideWorkflowRepair({
    facts,
    history:
      prepared.verified.state.workflowRuntime?.repairEpisode?.history ?? [],
    policy: profile.repairPolicy,
    maxHistoryRecords: profile.bounds.repairHistoryCount,
  });
  let pendingDecision: WorkflowRepairPendingDecision | undefined;
  if (decision.disposition === "manual-stop") {
    const attempt = prepared.verified.state.workflowRuntime?.currentAttempt;
    if (!attempt) {
      throw new Error("Workflow repair stop requires a current Attempt");
    }
    const policy = normalizeWorkflowRepairPolicy(profile.repairPolicy);
    const failureRevision =
      (prepared.verified.state.workflowRuntime?.revision ?? 0) + 1;
    const decisionId = `workflow-repair-${decision.signature.signatureHash.slice(0, 24)}`;
    const actionId = `workflow-repair-decision-${sha256(
      JSON.stringify(
        stableValue({
          runId: prepared.verified.state.runId,
          attemptId: attempt.id,
          signatureHash: decision.signature.signatureHash,
          failureRevision,
        }),
      ),
    ).slice(0, 24)}`;
    pendingDecision = {
      schemaVersion: 1,
      decisionId,
      actionId,
      signatureHash: decision.signature.signatureHash,
      failureRevision,
      attemptId: attempt.id,
      stepId: attempt.stepId,
      nodeId: prepared.node,
      cycleId: attempt.cycleId,
      visitOrdinal: attempt.visitOrdinal,
      retryOrdinal: attempt.retryOrdinal + 1,
      choices: structuredClone(policy.allowedChoices),
      rationale: structuredClone(policy.rationale),
      reviewer: structuredClone(policy.reviewer),
    };
  }
  return {
    signature: decision.signature,
    disposition: decision.disposition,
    reasonCode: decision.reasonCode,
    consecutiveFailures: decision.consecutiveFailures,
    totalFailures: decision.totalFailures,
    remainingFailures: decision.remainingFailures,
    overrideAccepted: decision.overrideAccepted,
    ...(decision.automaticRepair
      ? { automaticRepair: decision.automaticRepair }
      : {}),
    ...(pendingDecision ? { pendingDecision } : {}),
  };
}

export function repairFindings(state: RunState): WorkflowFinding[] {
  const episode = state.workflowRuntime?.repairEpisode;
  if (!episode?.signature) return [];
  if (episode.disposition === "warning") {
    return [
      repairStagnationWarningFinding(
        episode.signature.signatureHash,
        episode.consecutiveFailures,
        episode.remainingFailures,
      ),
    ];
  }
  if (episode.disposition === "manual-stop") {
    if (!episode.pendingDecision) {
      return [
        repairStagnationStopFinding(
          episode.signature.signatureHash,
          episode.consecutiveFailures,
          episode.remainingFailures,
          false,
        ),
      ];
    }
    return episode.reasonCode === "override-already-used"
      ? [repairOverrideExhaustedFinding(episode.signature.signatureHash)]
      : [
          repairStagnationStopFinding(
            episode.signature.signatureHash,
            episode.consecutiveFailures,
            episode.remainingFailures,
          ),
        ];
  }
  if (episode.disposition === "hard-stop") {
    return [repairIterationLimitFinding(episode.signature.signatureHash)];
  }
  return [];
}

export async function prepareWorkflowSubmission(
  target: WorkflowRunTarget,
  submission: WorkflowSubmission,
): Promise<PreparedWorkflowSubmission> {
  const location = resolveWorkflowRunLocation(target);
  const verified = await verifyStoredRun(location);
  throwOnDurableSubmissionConflict(verified, submission);
  if (
    submission.runId !== undefined &&
    submission.runId !== verified.state.runId
  )
    throw new Error("Submission runId does not match Run");
  if (
    !isDecisionSubmission(submission) &&
    submission.revision !== undefined &&
    submission.revision !== (verified.state.workflowRuntime?.revision ?? 0)
  )
    throw new Error("Submission revision does not match Run revision");
  if (
    !isDecisionSubmission(submission) &&
    submission.execution !== undefined &&
    !sameExecutionIdentity(submission.execution, verified.identity)
  )
    throw new Error("Submission execution identity does not match Run");
  const pending = verified.pending;
  if (
    !pending ||
    !verified.state.pending ||
    verified.state.status !== "waiting"
  ) {
    throw new Error(`Run is ${verified.state.status}`);
  }
  if (submission.actionId !== pending.id) {
    throw new Error(
      `Outcome does not match pending action: ${submission.actionId}`,
    );
  }
  const node = currentNode(verified.state, verified.identity, pending);
  if (pending.type === "ask_user" && !isDecisionSubmission(submission)) {
    throw new Error("Decision response required for pending ask_user action");
  }
  if (pending.type !== "ask_user" && isDecisionSubmission(submission)) {
    throw new Error(`Decision response cannot satisfy ${pending.type} action`);
  }
  if (submission.nodeId !== undefined && submission.nodeId !== node) {
    throw new Error(
      `Submission Node does not match pending Node: ${submission.nodeId}`,
    );
  }
  if (isDecisionSubmission(submission)) {
    validateDecisionResponse(verified, pending, node, submission);
  }
  return { location, verified, pending, node };
}

export function engineOutcome(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
  artifactMutation?: WorkflowArtifactMutation,
  repairFailure?: ReturnType<typeof repairFailureForSubmission>,
  artifactReceipts: readonly WorkflowArtifactReceipt[] = [],
): import("../engine/types.js").ActionOutcome {
  if (isWorkflowFinalizationAction(prepared.pending)) {
    if (!isDecisionSubmission(submission) || !submission.finalization) {
      throw new Error(
        "Workflow finalization confirmation requires a decision submission",
      );
    }
    return {
      actionId: prepared.pending.id,
      status: "succeeded",
      summary: `Workflow finalization ${submission.choiceId}.`,
      kind: "decision",
      decisionId: prepared.pending.finalization.decisionId,
      choiceId: submission.choiceId as "confirm" | "cancel",
      reviewer: structuredClone(submission.reviewer),
      ...(submission.rationale !== undefined
        ? { rationale: submission.rationale }
        : {}),
      finalization: {
        ...structuredClone(submission.finalization),
        decisionId: prepared.pending.finalization.decisionId,
        choiceId: submission.choiceId as "confirm" | "cancel",
      },
    };
  }
  if (isWorkflowRepairAction(prepared.pending)) {
    if (!isDecisionSubmission(submission)) {
      throw new Error(
        "Workflow repair decision requires a decision submission",
      );
    }
    const choice = prepared.pending.repair.choices.find(
      (candidate) => candidate.id === submission.choiceId,
    );
    if (!choice) {
      throw new Error(
        `Workflow repair choice is not declared: ${submission.choiceId}`,
      );
    }
    return {
      actionId: prepared.pending.id,
      status: "succeeded",
      summary: `Repair decision ${prepared.pending.repair.decisionId}: ${choice.id}`,
      revision: submission.revision,
      nodeId: submission.nodeId,
      cycleId: submission.cycleId,
      ...(submission.attemptId !== null
        ? { attemptId: submission.attemptId }
        : {}),
      repairDecision: {
        decisionId: prepared.pending.repair.decisionId,
        signatureHash: prepared.pending.repair.signatureHash,
        choiceId: choice.id,
        outcome: choice.outcome,
        reviewer: structuredClone(submission.reviewer),
        ...((submission.repair?.rationale ?? submission.rationale) !== undefined
          ? { rationale: submission.repair?.rationale ?? submission.rationale }
          : {}),
        ...(submission.repair?.hypothesis ||
        submission.repair?.summary ||
        choice.id === "retry-with-new-approach"
          ? {
              hypothesis:
                submission.repair?.hypothesis ??
                submission.repair?.summary ??
                submission.rationale,
            }
          : {}),
      },
    };
  }
  if (!isDecisionSubmission(submission)) {
    const artifacts = artifactMutation
      ? artifactMutation.artifactPaths
      : submission.artifacts;
    const evidence = submission.evidence
      ? structuredClone(submission.evidence)
      : {};
    delete evidence.verification;
    delete evidence.verificationReceipts;
    delete evidence.verificationReceiptIds;
    delete evidence.artifactReceipts;
    delete evidence["upstream-budget"];
    if (prepared.checkpointSpend)
      evidence["upstream-budget"] = structuredClone(prepared.checkpointSpend);
    if (artifactReceipts.length > 0)
      evidence.artifactReceipts = structuredClone(artifactReceipts);
    return {
      actionId: prepared.pending.id,
      status: submission.status,
      summary: submission.summary,
      ...(artifacts && Object.keys(artifacts).length > 0 ? { artifacts } : {}),
      ...(submission.state ? { state: submission.state } : {}),
      ...(Object.keys(evidence).length > 0 ? { evidence } : {}),
      ...(submission.routing ? { routing: submission.routing } : {}),
      ...(artifactMutation &&
      Object.keys(artifactMutation.selectedVersionIds).length > 0
        ? { artifactVersions: artifactMutation.selectedVersionIds }
        : submission.artifactVersions
          ? { artifactVersions: submission.artifactVersions }
          : {}),
      ...(artifactMutation &&
      (artifactMutation.verificationReceipts?.length ?? 0) > 0
        ? {
            verificationReceiptIds: artifactMutation.verificationReceipts!.map(
              (reference) => reference.receiptId,
            ),
          }
        : {}),
      ...(repairFailure ? { repairFailure } : {}),
      ...(submission.finalization
        ? { finalization: structuredClone(submission.finalization) }
        : {}),
    };
  }
  const node = prepared.verified.package.runtime!.protocol.nodes.find(
    (candidate) => candidate.id === prepared.node,
  )!;
  const decision = node.decision!;
  const choice = decision.choices.find(
    (candidate) => candidate.id === submission.choiceId,
  )!;
  return {
    actionId: prepared.pending.id,
    status: "succeeded",
    summary: `Decision ${decision.id}: ${choice.id}`,
    kind: "decision",
    revision: submission.revision,
    nodeId: submission.nodeId,
    cycleId: submission.cycleId,
    ...(submission.attemptId !== null
      ? { attemptId: submission.attemptId }
      : {}),
    decisionId: decision.id,
    choiceId: choice.id,
    reviewer: structuredClone(submission.reviewer),
    inputs: structuredClone(submission.inputs ?? {}),
    ...(submission.rationale !== undefined
      ? { rationale: submission.rationale }
      : {}),
    ...(submission.evidenceReferences
      ? { evidenceReferences: [...submission.evidenceReferences] }
      : {}),
    ...(prepared.pending.scope
      ? { scope: structuredClone(prepared.pending.scope) }
      : {}),
    ...(artifactMutation &&
    (artifactMutation.verificationReceipts?.length ?? 0) > 0
      ? {
          verificationReceiptIds: artifactMutation.verificationReceipts!.map(
            (reference) => reference.receiptId,
          ),
        }
      : {}),
    routing: {
      [decision.id]: choice.id,
      ...(choice.routing ?? {}),
    },
  };
}

async function receiptAttemptStartedAt(
  prepared: PreparedWorkflowSubmission,
): Promise<number | undefined> {
  const currentAttempt =
    prepared.verified.state.workflowRuntime?.currentAttempt;
  const protocol = prepared.verified.package.runtime!.protocol;
  const node = protocol.nodes.find(
    (candidate) => candidate.id === prepared.node,
  );
  if (
    !currentAttempt ||
    !node ||
    !node.outputSchemas.some((schemaId) =>
      protocol.outputSchemas.some(
        (schema) =>
          schema.id === schemaId &&
          schema.artifacts.some((artifact) => artifact.requireCurrentAttempt),
      ),
    )
  )
    return undefined;
  const trajectory = await readTrajectory(
    prepared.location.runRoot,
    prepared.verified.state.trajectoryRef,
    durabilityReadOptions(prepared.verified.state, "trajectoryBytes"),
  );
  const firstAction = trajectory.find(
    (event) =>
      event.type === "action_proposed" &&
      isRecord(event.data.action) &&
      event.data.action.attemptId === currentAttempt.id,
  );
  const timestamp = firstAction ? Date.parse(firstAction.timestamp) : NaN;
  return Number.isFinite(timestamp) ? timestamp : undefined;
}

export async function validateCompletion(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
  mutation?: WorkflowArtifactMutation,
): Promise<WorkflowCompletionValidation> {
  if (
    isDecisionSubmission(submission) ||
    submission.status !== "succeeded" ||
    !prepared.node
  ) {
    return { blockers: [], artifactReceipts: [] };
  }
  const originalProtocol = prepared.verified.package.runtime!.protocol;
  const checkpoint = returnCheckpointFor(prepared, submission);
  const activeProtocol = checkpoint
    ? checkpointProtocol(originalProtocol, prepared.node, checkpoint)
    : originalProtocol;
  const workflowNode = activeProtocol.nodes.find(
    (candidate) => candidate.id === prepared.node,
  );
  if (!workflowNode) {
    throw new Error(`WorkflowRuntime Node is missing: ${prepared.node}`);
  }
  const nativeBlocker = await nativeReopenBlocker(
    prepared.location.runRoot,
    prepared.verified.state,
    workflowNode,
    mutation?.versions,
  );
  if (nativeBlocker) return { blockers: [nativeBlocker], artifactReceipts: [] };
  const plan = checkpoint
    ? createCompletionPlan(workflowNode)
    : (prepared.verified.package.runtime!.completionPlans?.[prepared.node] ??
      createCompletionPlan(workflowNode));
  if (
    JSON.stringify(stableValue(plan)) !==
    JSON.stringify(stableValue(createCompletionPlan(workflowNode)))
  ) {
    throw new Error(
      `WorkflowRuntime completion plan does not match Node: ${prepared.node}`,
    );
  }
  const satisfiedGuardrails = new Set(
    workflowNode.guardrails
      .filter((guardrail) => guardrail.verification !== undefined)
      .filter((guardrail) =>
        (mutation?.verificationReceipts ?? []).some(
          (receipt) =>
            receipt.status === "passed" &&
            receipt.requirementId ===
              (guardrail.verification?.id ?? guardrail.id),
        ),
      )
      .map((guardrail) => `guardrail:${workflowNode.id}.${guardrail.id}`),
  );
  const attemptStartedAt = await receiptAttemptStartedAt(prepared);
  const selectedIds = new Set(
    Object.values(mutation?.selectedVersionIds ?? {}),
  );
  const selectedReceipts = [
    ...(prepared.verified.state.workflowRuntime?.artifactVersions ?? []),
    ...(mutation?.versions ?? []),
  ]
    .filter((version) => selectedIds.has(version.id) && version.receipt)
    .map((version) => version.receipt!);
  const state = prepared.verified.state;
  const attempt = state.workflowRuntime?.currentAttempt;
  return validateSuccessfulSubmission(
    prepared.location.runRoot,
    activeProtocol,
    workflowNode,
    plan,
    checkpoint && prepared.checkpointSpend
      ? {
          ...submission,
          evidence: {
            ...submission.evidence,
            "upstream-budget": prepared.checkpointSpend,
          },
        }
      : submission,
    {
      satisfiedGuardrails,
      externalRoots: state.workflowRuntime?.externalRoots,
      producer: attempt
        ? {
            runId: state.runId,
            nodeId: prepared.node,
            cycleId: attempt.cycleId,
            attemptId: attempt.id,
            actionId: prepared.pending.id,
            revision: state.workflowRuntime!.revision,
          }
        : undefined,
      attemptStartedAt,
      selectedReceipts:
        prepared.verified.package.runtime!.protocol.capabilities?.features.includes(
          "versioned-artifacts",
        )
          ? selectedReceipts
          : undefined,
    },
  );
}

export async function routeBlockers(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
  artifactMutation?: WorkflowArtifactMutation,
): Promise<string[]> {
  const protocol = prepared.verified.package.runtime!.protocol;
  if (
    isWorkflowRepairAction(prepared.pending) ||
    isWorkflowFinalizationAction(prepared.pending)
  )
    return [];
  if (
    (!isDecisionSubmission(submission) && submission.status !== "succeeded") ||
    !prepared.node ||
    !isRevisionedWorkflowProtocol(protocol)
  ) {
    return [];
  }
  const approvalArguments = [
    prepared.location.runRoot,
    protocol,
    prepared.verified.identity.nodeToStep,
  ] as const;
  const state = prepared.verified.state;
  if (isDecisionSubmission(submission)) {
    const choice = protocol.nodes
      .find((node) => node.id === prepared.node)
      ?.decision?.choices.find(
        (candidate) => candidate.id === submission.choiceId,
      );
    if (choice && (choice.eligibility || protocol.phaseHandoffs)) {
      const blockers = await choiceEligibilityBlockers(
        ...approvalArguments,
        prepared.node,
        choice,
        state.workflowRuntime,
      );
      if (blockers.length) return blockers;
    }
  }
  const current = await workflowApprovalBlockers(
    ...approvalArguments,
    prepared.node,
    state.workflowRuntime,
  );
  if (current.length) return current;
  try {
    const outcome = engineOutcome(prepared, submission, artifactMutation);
    const resolved = resolveWorkflowTransition(
      protocol,
      prepared.node,
      outcome,
      state.workflowRuntime,
      state.runId,
    );
    const nextRuntime = workflowStateWithArtifactMutation(
      state,
      artifactMutation,
    ).workflowRuntime;
    return workflowApprovalBlockers(
      ...approvalArguments,
      resolved.next,
      nextRuntime && resolved.workflowRuntime
        ? { ...nextRuntime, ...resolved.workflowRuntime }
        : nextRuntime,
      outcome,
    );
  } catch (error) {
    if (error instanceof WorkflowRouteResolutionError) {
      return error.blockers;
    }
    throw error;
  }
}

export async function artifactMutationForSubmission(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
): Promise<{
  mutation?: WorkflowArtifactMutation;
  blockers: string[];
}> {
  if (isDecisionSubmission(submission) || !prepared.node) {
    return { blockers: [] };
  }
  const versioned =
    prepared.verified.package.runtime!.protocol.capabilities?.features.includes(
      "versioned-artifacts",
    ) === true;
  if (!versioned) {
    return Object.keys(submission.artifactVersions ?? {}).length > 0
      ? {
          blockers: [
            "Workflow artifact selections require versioned-artifacts capability",
          ],
        }
      : { blockers: [] };
  }
  if (submission.status !== "succeeded") {
    return Object.keys(submission.artifacts ?? {}).length > 0
      ? {
          blockers: ["Failed submissions cannot update versioned artifacts"],
        }
      : { blockers: [] };
  }
  try {
    const original = prepared.verified.package.runtime!.protocol;
    const checkpoint = returnCheckpointFor(prepared, submission);
    if (checkpoint && Object.keys(submission.artifactVersions ?? {}).length)
      return {
        blockers: [
          "An upstream checkpoint requires fresh evidence from this Attempt",
        ],
      };
    const mutation = await prepareWorkflowArtifactMutation({
      runRoot: prepared.location.runRoot,
      protocol: checkpoint
        ? checkpointProtocol(original, prepared.node, checkpoint)
        : original,
      state: prepared.verified.state,
      nodeId: prepared.node,
      actionId: prepared.pending.id,
      attemptStartedAt: await receiptAttemptStartedAt(prepared),
      ...(submission.artifacts ? { artifacts: submission.artifacts } : {}),
      ...(submission.artifactVersions
        ? { artifactVersions: submission.artifactVersions }
        : {}),
    });
    if (checkpoint?.budget) {
      const log = mutation.versions.find(
        (version) => version.artifactId === checkpoint.budget!.logArtifact,
      );
      if (!log)
        return {
          blockers: [
            "An upstream checkpoint requires the native operation log",
          ],
        };
      prepared.checkpointSpend = await measuredReturnBudget(
        prepared.location.runRoot,
        original,
        prepared.verified.state.workflowRuntime!,
        checkpoint,
        log,
      );
    }
    if (checkpoint?.trigger) {
      const expectedHash = submission.evidence?.["upstream-trigger-hash"];
      if (
        expectedHash !== undefined &&
        mutation.versions.find(
          (version) => version.artifactId === checkpoint.trigger!.artifact,
        )?.contentHash !== expectedHash
      )
        return {
          blockers: [
            "The triggering report changed before its checkpoint was recorded",
          ],
        };
      try {
        await validateReturnTrigger(
          prepared.location.runRoot,
          original,
          prepared.verified.state,
          checkpoint,
          mutation.versions,
        );
      } catch (error) {
        return { blockers: [(error as Error).message] };
      }
    }
    return { mutation, blockers: [] };
  } catch (error) {
    if (error instanceof WorkflowArtifactValidationError) {
      return { blockers: [...error.blockers] };
    }
    if (error instanceof RaceSafeReadError) {
      return { blockers: [error.message] };
    }
    throw error;
  }
}

export function mergeWorkflowMutations(
  artifact: WorkflowArtifactMutation | undefined,
  verification: WorkflowArtifactMutation | undefined,
): WorkflowArtifactMutation | undefined {
  if (!artifact && !verification) return undefined;
  return {
    versions: [
      ...(artifact?.versions ?? []),
      ...(verification?.versions ?? []),
    ],
    selections: [
      ...(artifact?.selections ?? []),
      ...(verification?.selections ?? []),
    ],
    artifactPaths: {
      ...(artifact?.artifactPaths ?? {}),
      ...(verification?.artifactPaths ?? {}),
    },
    selectedVersionIds: {
      ...(artifact?.selectedVersionIds ?? {}),
      ...(verification?.selectedVersionIds ?? {}),
    },
    ...(verification?.verificationReceipts ||
    verification?.verificationReceiptRecords
      ? {
          verificationReceipts: [
            ...(artifact?.verificationReceipts ?? []),
            ...(verification.verificationReceipts ?? []),
          ],
          verificationReceiptRecords: [
            ...(artifact?.verificationReceiptRecords ?? []),
            ...(verification.verificationReceiptRecords ?? []),
          ],
        }
      : artifact?.verificationReceipts || artifact?.verificationReceiptRecords
        ? {
            verificationReceipts: [...(artifact.verificationReceipts ?? [])],
            verificationReceiptRecords: [
              ...(artifact.verificationReceiptRecords ?? []),
            ],
          }
        : {}),
  };
}

export async function blockedContinuation(
  prepared: PreparedWorkflowSubmission,
  blockers: readonly string[],
): Promise<WorkflowContinuation> {
  const projected = boundWorkflowFindings([
    ...blockers.map((blocker) =>
      findingFromBlocker(blocker, {
        actionId: prepared.pending.id,
        nodeId: prepared.node,
      }),
    ),
    ...repairFindings(prepared.verified.state),
  ]);
  return {
    disposition: "blocked",
    runId: prepared.verified.state.runId,
    revision: prepared.verified.state.workflowRuntime?.revision ?? 0,
    currentNode: prepared.node,
    cycleId:
      prepared.verified.state.workflowRuntime?.currentCycle?.id ??
      prepared.verified.state.workflowRuntime?.currentAttempt?.cycleId ??
      null,
    attemptId:
      prepared.verified.state.workflowRuntime?.currentAttempt?.id ?? null,
    visitOrdinal:
      prepared.verified.state.workflowRuntime?.currentAttempt?.visitOrdinal ??
      null,
    retryOrdinal:
      prepared.verified.state.workflowRuntime?.currentAttempt?.retryOrdinal ??
      null,
    pendingAction: await eligibleDecisionAction(
      prepared.location.runRoot,
      prepared.verified.package.runtime!.protocol,
      prepared.verified.state,
      prepared.verified.identity,
      prepared.pending,
    ),
    completion: completionPlan(
      prepared.verified.package.runtime!.protocol,
      prepared.node,
    ),
    receiptOutputs: workflowReceiptOutputs(
      prepared.verified.package.runtime!.protocol,
      prepared.node,
      prepared.location.runRoot,
      prepared.verified.state.workflowRuntime?.externalRoots,
    ),
    execution: structuredClone(prepared.verified.identity),
    decisionReceipts: structuredClone(
      prepared.verified.state.workflowRuntime?.decisionReceipts ?? [],
    ),
    verificationReceipts: structuredClone(
      prepared.verified.state.workflowRuntime?.verificationReceipts ?? [],
    ),
    cycles: structuredClone(
      prepared.verified.state.workflowRuntime?.cycles ?? [],
    ),
    visits: structuredClone(
      prepared.verified.state.workflowRuntime?.visits ?? [],
    ),
    artifactVersions: structuredClone(
      prepared.verified.state.workflowRuntime?.artifactVersions ?? [],
    ),
    artifactSelections: structuredClone(
      prepared.verified.state.workflowRuntime?.artifactSelections ?? [],
    ),
    contentSnapshots: structuredClone(
      prepared.verified.state.workflowRuntime?.contentSnapshots ?? [],
    ),
    currentArtifactVersions: currentWorkflowArtifactVersions(
      prepared.verified.state.workflowRuntime,
    ),
    findings: projected.findings,
    findingSummary: projected.summary,
    requiresUserDecision: projected.findings.some(
      (finding) => finding.requiresUserDecision,
    ),
    blockers: legacyBlockersFromFindings("blocked", projected.findings),
    ...(prepared.verified.state.workflowRuntime?.repairEpisode
      ? {
          repair: boundedRepairEpisode(
            prepared.verified.state.workflowRuntime.repairEpisode,
          ),
        }
      : {}),
    ...(prepared.verified.state.workflowRuntime?.finalization
      ? {
          finalization: structuredClone(
            prepared.verified.state.workflowRuntime.finalization,
          ),
        }
      : {}),
  };
}

export async function validateFinalizationEvidenceBindings(
  location: ResolvedWorkflowRunLocation,
  state: RunState,
  definition: WorkflowFinalizationDefinition,
  profile: WorkflowDurabilityProfile,
): Promise<void> {
  for (const receiptId of definition.requiredVerificationReceiptIds ?? []) {
    const reference = state.workflowRuntime?.verificationReceipts.find(
      (candidate) => candidate.receiptId === receiptId,
    );
    if (!reference) {
      throw new Error(
        `Workflow finalization verification receipt is missing: ${receiptId}`,
      );
    }
    if (reference.status !== "passed") {
      throw new Error(
        `Workflow finalization verification receipt is not passed: ${receiptId}`,
      );
    }
    const receipt = await readWorkflowVerificationReceipt(
      location.runRoot,
      reference.receiptHash,
      profile,
    );
    if (
      !receipt ||
      !sameStableValue(workflowVerificationReceiptReference(receipt), reference)
    ) {
      throw new Error(
        `Workflow finalization verification receipt is stale: ${receiptId}`,
      );
    }
  }
  if (definition.requireContentSnapshot === true) {
    const reference = state.workflowRuntime?.contentSnapshots?.at(-1);
    const policy = profile.snapshotPolicy;
    if (!reference || !policy) {
      throw new Error("Workflow finalization requires a content snapshot");
    }
    const snapshot = await readWorkflowContentSnapshot(
      location.runRoot,
      reference.hash,
      policy.limits.maxManifestBytes,
    );
    if (
      !snapshot ||
      hashWorkflowContentSnapshot(snapshot) !== reference.hash ||
      !reference.complete ||
      !snapshot.complete
    ) {
      throw new Error("Workflow finalization content snapshot is stale");
    }
  }
}

export async function finalizationSubmissionBlockers(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
): Promise<string[]> {
  const definition = prepared.verified.package.runtime?.protocol.finalization;
  const profile = prepared.verified.identity.durabilityProfile;
  if (!definition || !profile) return [];
  if (isWorkflowFinalizationAction(prepared.pending)) {
    await validateFinalizationEvidenceBindings(
      prepared.location,
      prepared.verified.state,
      definition,
      profile,
    );
    const preview = await buildWorkflowFinalizationPreview({
      baseRoot: prepared.location.contentSnapshotRoot,
      state: prepared.verified.state,
      execution: prepared.verified.identity,
      definition,
      profile,
    });
    return preview.planHash === prepared.pending.finalization.planHash
      ? []
      : ["Workflow finalization preview is stale"];
  }
  if (
    !isDecisionSubmission(submission) &&
    submission.finalization?.planHash !== undefined
  ) {
    await validateFinalizationEvidenceBindings(
      prepared.location,
      prepared.verified.state,
      definition,
      profile,
    );
    const preview = await buildWorkflowFinalizationPreview({
      baseRoot: prepared.location.contentSnapshotRoot,
      state: prepared.verified.state,
      execution: prepared.verified.identity,
      definition,
      profile,
    });
    return preview.planHash === submission.finalization.planHash
      ? []
      : ["Workflow finalization preview is stale"];
  }
  return [];
}

export async function validateWorkflowSubmission(
  target: WorkflowRunTarget,
  submission: WorkflowSubmission,
): Promise<WorkflowContinuation> {
  return withStructuredRuntimeErrors(async () => {
    const location = resolveWorkflowRunLocation(target);
    const journal = await readWorkflowTransitionJournal(location.runRoot);
    if (journal) return recoveryRequiredContinuation(location, journal);
    const checkpointRecovery = await readWorkflowCheckpointRecoveryJournal(
      location.runRoot,
    );
    if (checkpointRecovery) {
      return checkpointRecoveryRequiredContinuation(
        location,
        checkpointRecovery,
      );
    }
    const profile = await durabilityProfileForLocation(location);
    if (usesWorkflowFinalization(profile)) {
      const transaction = await readWorkflowFinalizationTransaction(
        location.runRoot,
        profile!,
      );
      if (transaction) {
        return finalizationRecoveryRequiredContinuation(location, transaction);
      }
    }
    validateSubmission(submission);
    let prepared: PreparedWorkflowSubmission;
    try {
      prepared = await prepareWorkflowSubmission(target, submission);
    } catch (error) {
      if (error instanceof WorkflowRevisionConflictError) {
        return conflictContinuation(error.verified, error.finding);
      }
      throw error;
    }
    const artifact = await artifactMutationForSubmission(prepared, submission);
    if (artifact.blockers.length > 0) {
      return blockedContinuation(prepared, artifact.blockers);
    }
    const verification = await verificationMutationForSubmission(
      prepared,
      submission,
      artifact.mutation,
    );
    if (verification.blockers.length > 0) {
      return blockedContinuation(prepared, verification.blockers);
    }
    const mutation = mergeWorkflowMutations(
      artifact.mutation,
      verification.mutation,
    );
    const completion = await validateCompletion(prepared, submission, mutation);
    if (completion.blockers.length > 0) {
      return blockedContinuation(prepared, completion.blockers);
    }
    const routeFindings = await routeBlockers(prepared, submission, mutation);
    if (routeFindings.length > 0) {
      return blockedContinuation(prepared, routeFindings);
    }
    const finalizationBlockers = await finalizationSubmissionBlockers(
      prepared,
      submission,
    );
    if (finalizationBlockers.length > 0) {
      return blockedContinuation(prepared, finalizationBlockers);
    }
    return continuationFromVerifiedRun(
      prepared.verified,
      prepared.location.runRoot,
    );
  });
}
