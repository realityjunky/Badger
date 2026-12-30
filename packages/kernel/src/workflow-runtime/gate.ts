import type { EngineAction, RunState } from "../engine/types.js";
import type {
  DecisionScalar,
  WorkflowDecisionInputSchema,
  WorkflowFinalizationPendingConfirmation,
  WorkflowProtocol,
  WorkflowRepairPendingDecision,
  WorkflowReviewerAttestation,
  WorkflowReviewerPolicy,
} from "../types.js";
import { choiceEligibilityBlockers } from "./approval-requirements.js";
import { validateWorkflowDecisionScopeResponse } from "./decision-scope.js";
import { normalizeWorkflowDurabilityProtocol } from "./durability.js";
import { normalizeWorkflowFinalizationDefinition } from "./finalization.js";
import {
  hashWorkflowRepairText,
  isWorkflowRepairAction,
  normalizeWorkflowRepairPolicy,
  normalizeWorkflowRepairText,
} from "./repair.js";
import type {
  WorkflowContinuation,
  WorkflowDecisionSubmission,
  WorkflowExecutionIdentity,
  WorkflowGateAnswer,
} from "./types.js";
import { returnEdge } from "./upstream-return.js";

import { isWorkflowFinalizationAction } from "./finalization-flow.js";
import type { VerifiedWorkflowRun } from "./run-verification.js";
import {
  currentNode,
  sameExecutionIdentity,
  sameStableValue,
} from "./shared.js";
import { validateSubmission } from "./submission.js";

export const DECISION_SUBMISSION_KEYS = new Set([
  "kind",
  "actionId",
  "runId",
  "revision",
  "nodeId",
  "cycleId",
  "attemptId",
  "decisionId",
  "choiceId",
  "reviewer",
  "inputs",
  "rationale",
  "evidenceReferences",
  "scope",
  "execution",
  "protocolHash",
  "packageHash",
  "snapshotHash",
  "verification",
  "verificationReceipts",
  "verificationReceiptIds",
  "receiptIds",
  "repair",
  "finalization",
]);

export function validateScalarRecord(
  value: unknown,
  label: string,
): asserts value is Record<string, DecisionScalar> {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    throw new Error(`${label} must be an object`);
  }
  for (const [key, entry] of Object.entries(value)) {
    if (!key || entry === null) {
      throw new Error(`${label} must contain scalar values`);
    }
    if (
      typeof entry !== "string" &&
      typeof entry !== "number" &&
      typeof entry !== "boolean"
    ) {
      throw new Error(`${label} must contain scalar values`);
    }
    if (typeof entry === "number" && !Number.isFinite(entry)) {
      throw new Error(`${label} must contain finite numbers`);
    }
  }
}

export function validateDecisionInputSchema(
  schema: WorkflowDecisionInputSchema,
  inputs: Record<string, DecisionScalar>,
): void {
  const fields = new Map(schema.fields.map((field) => [field.id, field]));
  for (const key of Object.keys(inputs)) {
    if (!fields.has(key)) {
      throw new Error(`Decision input is not declared: ${key}`);
    }
  }
  for (const field of schema.fields) {
    const value = inputs[field.id];
    if (value === undefined) {
      if (field.required) {
        throw new Error(`Missing required decision input: ${field.id}`);
      }
      continue;
    }
    if (
      (field.type === "string" && typeof value !== "string") ||
      (field.type === "number" &&
        (typeof value !== "number" || !Number.isFinite(value))) ||
      (field.type === "boolean" && typeof value !== "boolean")
    ) {
      throw new Error(`Decision input has the wrong type: ${field.id}`);
    }
    const allowed = field.values ?? field.enum;
    if (allowed && !allowed.some((candidate) => candidate === value)) {
      throw new Error(`Decision input has an invalid value: ${field.id}`);
    }
  }
}

export function validateReviewer(
  reviewer: unknown,
  policy: WorkflowReviewerPolicy | undefined,
): void {
  if (!reviewer || typeof reviewer !== "object" || Array.isArray(reviewer)) {
    throw new Error("Decision reviewer attestation must be an object");
  }
  const attestation = reviewer as {
    subject?: unknown;
    authorities?: unknown;
  };
  const unknown = Object.keys(reviewer as Record<string, unknown>).find(
    (key) => key !== "subject" && key !== "authorities",
  );
  if (unknown) {
    throw new Error(
      `Decision reviewer attestation has unknown field: ${unknown}`,
    );
  }
  if (typeof attestation.subject !== "string" || !attestation.subject) {
    throw new Error("Decision reviewer subject must be non-empty");
  }
  if (
    !Array.isArray(attestation.authorities) ||
    attestation.authorities.length === 0 ||
    attestation.authorities.some(
      (authority) => typeof authority !== "string" || !authority,
    )
  ) {
    throw new Error("Decision reviewer authorities must be non-empty strings");
  }
  if (
    new Set(attestation.authorities).size !== attestation.authorities.length
  ) {
    throw new Error(
      "Decision reviewer authorities must not contain duplicates",
    );
  }
  const subjects = policy?.subjects ?? [];
  if (subjects.length > 0 && !subjects.includes(attestation.subject)) {
    throw new Error(
      `Decision reviewer subject is not authorized: ${attestation.subject}`,
    );
  }
  const authorities = attestation.authorities as string[];
  for (const required of policy?.authorities ?? []) {
    if (!authorities.includes(required)) {
      throw new Error(`Decision reviewer lacks authority: ${required}`);
    }
  }
}

/** The context a person reviews, also compared before delivering their answer. */
export function workflowGateBinding(current: WorkflowContinuation) {
  return {
    runId: current.runId,
    revision: current.revision,
    nodeId: current.currentNode,
    cycleId: current.cycleId,
    attemptId: current.attemptId,
    execution: current.execution,
    pendingAction: current.pendingAction,
  };
}

/** Apply the same published-policy normalization as runtime compilation. */
export function workflowGatePolicy(
  protocol: WorkflowProtocol,
  current: WorkflowContinuation,
): WorkflowReviewerPolicy {
  const normalized = normalizeWorkflowDurabilityProtocol(protocol);
  const action = current.pendingAction;
  let policy: WorkflowReviewerPolicy | undefined;
  if (action?.finalization && normalized.finalization) {
    policy = normalizeWorkflowFinalizationDefinition(normalized.finalization)
      .confirmation?.reviewer;
  } else if (action?.repair) {
    policy = normalized.capabilities?.durability?.repairPolicy?.reviewer;
  } else {
    const decision = normalized.nodes.find(
      (node) => node.id === current.currentNode,
    )?.decision;
    if (!decision || decision.id !== action?.decisionId)
      throw new Error("The pending gate has no matching published decision");
    policy = decision.reviewer;
  }
  return {
    subjects: [...(policy?.subjects ?? [])].sort(),
    authorities: [...(policy?.authorities ?? [])].sort(),
  };
}

/** Prepare a human response without evaluating or advancing a Run. */
export function prepareWorkflowGateAnswer(
  current: WorkflowContinuation,
  answer: WorkflowGateAnswer,
  reviewer: WorkflowReviewerAttestation,
): WorkflowDecisionSubmission {
  const action = current.pendingAction;
  if (action?.type !== "ask_user" || !action.decisionId)
    throw new Error("The Run has no answerable human gate");
  if (
    !answer ||
    typeof answer !== "object" ||
    Array.isArray(answer) ||
    Object.keys(answer).some(
      (key) => !["choiceId", "inputs", "rationale"].includes(key),
    )
  )
    throw new Error(
      "A gate answer accepts only choiceId, inputs, and rationale",
    );
  const choice = action.choices?.find(
    (choice) => choice.id === answer.choiceId,
  );
  if (!choice) throw new Error("Choose one of the pending gate's choices");
  const inputs = answer.inputs ?? {};
  validateScalarRecord(inputs, "Decision inputs");
  validateDecisionInputSchema(
    choice.requiredInputs ??
      action.requiredInputs ?? { type: "object", fields: [] },
    inputs,
  );
  if (
    answer.rationale !== undefined &&
    (typeof answer.rationale !== "string" || !answer.rationale.trim())
  )
    throw new Error("Gate rationale must contain text");
  if (action.rationale?.required && !answer.rationale?.trim())
    throw new Error("Gate rationale is required");
  validateReviewer(reviewer, action.reviewer);
  const submission: WorkflowDecisionSubmission = {
    kind: "decision",
    actionId: action.id,
    runId: current.runId,
    revision: current.revision,
    nodeId: current.currentNode,
    cycleId: current.cycleId,
    attemptId: current.attemptId,
    execution: structuredClone(current.execution),
    decisionId: action.decisionId,
    choiceId: answer.choiceId,
    reviewer: structuredClone(reviewer),
    ...(answer.inputs === undefined ? {} : { inputs: structuredClone(inputs) }),
    ...(answer.rationale === undefined ? {} : { rationale: answer.rationale }),
    ...(action.scope === undefined
      ? {}
      : { scope: structuredClone(action.scope) }),
    ...(action.repair && answer.choiceId === "retry-with-new-approach"
      ? {
          repair: {
            expectedSignatureHash: action.repair.signatureHash,
            hypothesis: answer.rationale,
          },
        }
      : {}),
    ...(action.finalization === undefined
      ? {}
      : {
          finalization: {
            planHash: action.finalization.planHash,
            decisionId: action.finalization.decisionId,
            choiceId: answer.choiceId as "confirm" | "cancel",
            contentSnapshotHash: action.finalization.contentSnapshotHash,
            verificationReceiptIds: [
              ...action.finalization.verificationReceiptIds,
            ],
          },
        }),
  };
  if (isWorkflowRepairAction(action))
    validateRepairDecisionResponse(
      current,
      action,
      current.currentNode,
      submission,
    );
  if (isWorkflowFinalizationAction(action))
    validateFinalizationDecisionResponse(current, action, submission);
  validateSubmission(submission);
  return submission;
}

function validateDecisionExecution(
  submission: WorkflowDecisionSubmission,
  expected: WorkflowExecutionIdentity,
): void {
  const flatIdentity = {
    protocolHash: submission.protocolHash,
    packageHash: submission.packageHash,
    snapshotHash: submission.snapshotHash,
  };
  const hasFlatIdentity = Object.values(flatIdentity).some(
    (value) => value !== undefined,
  );
  if (hasFlatIdentity) {
    if (
      Object.values(flatIdentity).some(
        (value) => typeof value !== "string" || !/^[a-f0-9]{64}$/u.test(value),
      ) ||
      flatIdentity.protocolHash !== expected.protocolHash ||
      flatIdentity.packageHash !== expected.packageHash ||
      flatIdentity.snapshotHash !== expected.snapshotHash
    ) {
      throw new Error(
        "Decision response execution identity does not match Run",
      );
    }
  }
  if (submission.execution !== undefined) {
    if (!sameExecutionIdentity(submission.execution, expected)) {
      throw new Error(
        "Decision response execution identity does not match Run",
      );
    }
    return;
  }
  if (!hasFlatIdentity) {
    throw new Error("Decision response execution identity is required");
  }
}

export async function eligibleDecisionAction(
  runRoot: string,
  protocol: WorkflowProtocol,
  state: RunState,
  identity: WorkflowExecutionIdentity,
  action: EngineAction | null,
) {
  if (action?.type !== "ask_user" || action.repair || action.finalization)
    return action;
  const node = protocol.nodes.find(
    (candidate) => candidate.id === currentNode(state, identity, action),
  );
  if (
    !node?.decision ||
    node.decision.id !== action.decisionId ||
    !node.decision.choices.some(
      (choice) =>
        choice.eligibility || returnEdge(protocol, node.id, choice.id),
    )
  )
    return action;
  const visible = new Set<string>();
  for (const choice of node.decision.choices) {
    const reasons = await choiceEligibilityBlockers(
      runRoot,
      protocol,
      identity.nodeToStep,
      node.id,
      choice,
      state.workflowRuntime,
    );
    if (!reasons.length) visible.add(choice.id);
  }
  const choices = action.choices?.filter((choice) => visible.has(choice.id));
  return choices?.length ? { ...action, choices } : null;
}

export function validateDecisionResponse(
  verified: VerifiedWorkflowRun,
  pending: EngineAction,
  node: string | null,
  submission: WorkflowDecisionSubmission,
): void {
  if (pending.type !== "ask_user") {
    throw new Error(`Decision response cannot satisfy ${pending.type} action`);
  }
  const gateContext: WorkflowGateContext = {
    execution: verified.identity,
    revision: verified.state.workflowRuntime?.revision ?? 0,
    repair: verified.state.workflowRuntime?.repairEpisode,
    finalization: verified.state.workflowRuntime?.finalization,
  };
  if (isWorkflowFinalizationAction(pending)) {
    validateFinalizationDecisionResponse(gateContext, pending, submission);
    return;
  }
  if (isWorkflowRepairAction(pending)) {
    validateRepairDecisionResponse(gateContext, pending, node, submission);
    return;
  }
  const runtimeState = verified.state.workflowRuntime;
  if (!runtimeState) {
    throw new Error(
      "Decision response requires revisioned WorkflowRuntime state",
    );
  }
  if (submission.revision !== runtimeState.revision) {
    throw new Error(
      `Decision response revision does not match Run revision: ${submission.revision}`,
    );
  }
  if (submission.nodeId !== node) {
    throw new Error(
      `Decision Node does not match pending Node: ${submission.nodeId}`,
    );
  }
  if (submission.attemptId !== pending.attemptId) {
    throw new Error(
      `Decision Attempt does not match pending Attempt: ${submission.attemptId}`,
    );
  }
  if (submission.cycleId !== (pending.cycleId ?? null)) {
    throw new Error(
      `Decision Cycle does not match pending Cycle: ${submission.cycleId}`,
    );
  }
  validateDecisionExecution(submission, verified.identity);
  const workflowNode = verified.package.runtime!.protocol.nodes.find(
    (candidate) => candidate.id === node,
  );
  if (!workflowNode?.decision) {
    throw new Error(
      `WorkflowRuntime decision Node is missing: ${node ?? "(none)"}`,
    );
  }
  if (
    submission.decisionId &&
    submission.decisionId !== workflowNode.decision.id
  ) {
    throw new Error(
      `Decision id does not match pending decision: ${submission.decisionId}`,
    );
  }
  const choice = workflowNode.decision.choices.find(
    (candidate) => candidate.id === submission.choiceId,
  );
  if (!choice) {
    throw new Error(`Decision choice is not declared: ${submission.choiceId}`);
  }
  if (pending.decisionId !== workflowNode.decision.id) {
    throw new Error("WorkflowRuntime pending decision identity is invalid");
  }
  if (!pending.choices?.some((candidate) => candidate.id === choice.id)) {
    throw new Error(
      `Decision choice is not accepted by pending action: ${choice.id}`,
    );
  }
  validateWorkflowDecisionScopeResponse(
    pending.scope,
    submission.scope,
    submission.evidenceReferences,
  );
  validateReviewer(submission.reviewer, workflowNode.decision.reviewer);
  const inputs = submission.inputs ?? {};
  validateDecisionInputSchema(
    choice.inputs ??
      workflowNode.decision.inputs ?? { type: "object", fields: [] },
    inputs,
  );
  if (pending.rationale?.required && !submission.rationale) {
    throw new Error("Decision rationale is required");
  }
  if (submission.repair !== undefined) {
    throw new Error(
      "Repair decision fields are only valid for a repair action",
    );
  }
}

type WorkflowGateContext = Pick<
  WorkflowContinuation,
  "execution" | "revision" | "repair" | "finalization"
>;

function validateFinalizationDecisionResponse(
  context: WorkflowGateContext,
  pending: EngineAction & {
    finalization: WorkflowFinalizationPendingConfirmation;
  },
  submission: WorkflowDecisionSubmission,
): void {
  const finalization = pending.finalization;
  const stateFinalization = context.finalization;
  if (
    !stateFinalization ||
    stateFinalization.status !== "awaiting-confirmation" ||
    !stateFinalization.pendingConfirmation ||
    !sameStableValue(stateFinalization.pendingConfirmation, finalization)
  ) {
    throw new Error("Workflow finalization confirmation state is invalid");
  }
  if (
    submission.revision !== context.revision ||
    submission.nodeId !== null ||
    submission.attemptId !== null ||
    submission.cycleId !== null
  ) {
    throw new Error(
      "Workflow finalization confirmation context does not match the Run",
    );
  }
  validateDecisionExecution(submission, context.execution);
  if (
    submission.decisionId !== undefined &&
    submission.decisionId !== finalization.decisionId
  ) {
    throw new Error(
      "Workflow finalization decision id does not match the pending action",
    );
  }
  if (submission.choiceId !== "confirm" && submission.choiceId !== "cancel") {
    throw new Error("Workflow finalization choice is invalid");
  }
  if (submission.inputs && Object.keys(submission.inputs).length > 0) {
    throw new Error(
      "Workflow finalization confirmation does not accept inputs",
    );
  }
  if (
    submission.scope !== undefined ||
    submission.evidenceReferences !== undefined ||
    submission.repair !== undefined
  ) {
    throw new Error(
      "Workflow finalization confirmation does not accept extra scope",
    );
  }
  validateReviewer(submission.reviewer, finalization.reviewer);
  const input = submission.finalization;
  if (
    !input ||
    input.planHash !== finalization.planHash ||
    input.decisionId !== finalization.decisionId ||
    input.choiceId !== submission.choiceId ||
    input.contentSnapshotHash !== finalization.contentSnapshotHash ||
    !sameStableValue(
      [...(input.verificationReceiptIds ?? [])].sort((left, right) =>
        left.localeCompare(right),
      ),
      finalization.verificationReceiptIds,
    )
  ) {
    throw new Error("Workflow finalization confirmation is stale");
  }
  if (finalization.rationale.required && !submission.rationale) {
    throw new Error("Workflow finalization confirmation rationale is required");
  }
  if (
    submission.rationale !== undefined &&
    Buffer.byteLength(submission.rationale, "utf8") >
      (context.execution.durabilityProfile?.bounds.finalizationContentBytes ??
        64 * 1024)
  ) {
    throw new Error(
      "Workflow finalization confirmation rationale exceeds its bound",
    );
  }
}

function validateRepairDecisionResponse(
  context: WorkflowGateContext,
  pending: EngineAction & {
    repair: WorkflowRepairPendingDecision;
  },
  node: string | null,
  submission: WorkflowDecisionSubmission,
): void {
  const repair = pending.repair;
  const episode = context.repair;
  if (!episode || episode.pendingDecision === undefined) {
    throw new Error("Workflow repair decision state is missing");
  }
  if (
    submission.revision !== context.revision ||
    submission.nodeId !== repair.nodeId ||
    submission.attemptId !== repair.attemptId ||
    submission.cycleId !== repair.cycleId
  ) {
    throw new Error("Workflow repair decision context does not match the Run");
  }
  if (node !== repair.nodeId) {
    throw new Error("Workflow repair decision Node does not match the Run");
  }
  validateDecisionExecution(submission, context.execution);
  if (
    submission.decisionId !== undefined &&
    submission.decisionId !== repair.decisionId
  ) {
    throw new Error(
      "Workflow repair decision id does not match the pending action",
    );
  }
  const choice = repair.choices.find(
    (candidate) => candidate.id === submission.choiceId,
  );
  if (!choice) {
    throw new Error(
      `Workflow repair choice is not declared: ${submission.choiceId}`,
    );
  }
  if (submission.inputs && Object.keys(submission.inputs).length > 0) {
    throw new Error("Workflow repair decisions do not accept inputs");
  }
  if (
    submission.scope !== undefined ||
    submission.evidenceReferences !== undefined
  ) {
    throw new Error("Workflow repair decisions do not accept evidence scope");
  }
  validateReviewer(submission.reviewer, repair.reviewer);
  const policy = context.execution.durabilityProfile?.repairPolicy;
  if (!policy) throw new Error("Workflow repair decision policy is missing");
  const normalizedPolicy = normalizeWorkflowRepairPolicy(policy);
  const repairInput = submission.repair;
  if (
    repairInput !== undefined &&
    (!repairInput ||
      typeof repairInput !== "object" ||
      Array.isArray(repairInput))
  ) {
    throw new Error("Workflow repair input must be an object");
  }
  if (repairInput !== undefined) {
    const unknown = Object.keys(repairInput).find(
      (key) =>
        ![
          "expectedSignatureHash",
          "signatureHash",
          "rationale",
          "hypothesis",
          "summary",
        ].includes(key),
    );
    if (unknown)
      throw new Error(`Workflow repair input has unknown field: ${unknown}`);
    if (
      repairInput.expectedSignatureHash !== undefined &&
      repairInput.signatureHash !== undefined &&
      repairInput.expectedSignatureHash !== repairInput.signatureHash
    ) {
      throw new Error("Workflow repair input signature aliases disagree");
    }
    for (const [label, value] of [
      ["expectedSignatureHash", repairInput.expectedSignatureHash],
      ["signatureHash", repairInput.signatureHash],
      ["rationale", repairInput.rationale],
      ["hypothesis", repairInput.hypothesis],
      ["summary", repairInput.summary],
    ] as const) {
      if (value !== undefined && typeof value !== "string") {
        throw new Error(`Workflow repair input ${label} must be a string`);
      }
    }
  }
  const expectedSignature =
    repairInput?.expectedSignatureHash ?? repairInput?.signatureHash;
  if (
    expectedSignature !== undefined &&
    expectedSignature !== repair.signatureHash
  ) {
    throw new Error(
      "Workflow repair decision signature does not match the pending episode",
    );
  }
  const rawRationale = repairInput?.rationale ?? submission.rationale;
  const rawHypothesis =
    repairInput?.hypothesis ??
    repairInput?.summary ??
    (choice.id === "retry-with-new-approach"
      ? submission.rationale
      : undefined);
  const rationale =
    rawRationale === undefined
      ? undefined
      : normalizeWorkflowRepairText(rawRationale, "Workflow repair rationale");
  const hypothesis =
    rawHypothesis === undefined
      ? undefined
      : normalizeWorkflowRepairText(
          rawHypothesis,
          "Workflow repair hypothesis",
        );
  if (repair.rationale.required && !rationale) {
    throw new Error("Workflow repair decision rationale is required");
  }
  if (
    rationale !== undefined &&
    Buffer.byteLength(rationale, "utf8") >
      normalizedPolicy.maxOverrideRationaleBytes
  )
    throw new Error("Workflow repair rationale exceeds its bound");
  const overrideRequested =
    expectedSignature !== undefined || hypothesis !== undefined;
  if (!overrideRequested) return;
  if (choice.outcome !== "retry") {
    throw new Error("Workflow repair override must choose a retry outcome");
  }
  if (!normalizedPolicy.allowOneTimeOverride) {
    throw new Error("Workflow repair override is not allowed by policy");
  }
  if (episode.totalFailures >= normalizedPolicy.maxFailures) {
    throw new Error("Workflow repair hard stop cannot be overridden");
  }
  if (expectedSignature !== repair.signatureHash) {
    throw new Error(
      "Workflow repair override requires the current failure signature",
    );
  }
  if (!rationale || !hypothesis) {
    throw new Error(
      "Workflow repair override requires rationale and hypothesis",
    );
  }
  if (
    Buffer.byteLength(rationale, "utf8") >
      normalizedPolicy.maxOverrideRationaleBytes ||
    Buffer.byteLength(hypothesis, "utf8") >
      normalizedPolicy.maxOverrideRationaleBytes
  ) {
    throw new Error("Workflow repair override rationale exceeds its bound");
  }
  const overrideAlreadyUsed = episode.history.some(
    (record) =>
      record.kind === "override" &&
      record.signatureHash === repair.signatureHash,
  );
  if (overrideAlreadyUsed || episode.reasonCode === "override-already-used") {
    throw new Error(
      "Workflow repair override has already been used for this signature",
    );
  }
  const hypothesisHash = hashWorkflowRepairText(
    hypothesis,
    "Workflow repair hypothesis",
    normalizedPolicy.maxOverrideRationaleBytes,
  );
  if (
    episode.history.some(
      (record) =>
        record.signatureHash === repair.signatureHash &&
        ((record.kind === "override" &&
          record.hypothesisHash === hypothesisHash) ||
          (record.kind === "decision" &&
            record.hypothesisHash === hypothesisHash)),
    )
  ) {
    throw new Error(
      "Workflow repair override hypothesis is not materially new",
    );
  }
}
