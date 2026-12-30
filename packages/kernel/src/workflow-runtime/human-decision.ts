import { createWorkflowRuntime as localRuntime } from "./runtime.js";
import { prepareWorkflowGateAnswer, workflowGateBinding } from "./gate.js";
import type { WorkflowRuntime } from "./types.js";
import { canonicalHash, canonicalJson } from "../util.js";
import type {
  WorkflowContinuation,
  WorkflowDecisionSubmission,
  WorkflowGateAnswer,
} from "./types.js";

export interface HumanDecisionPreview {
  readonly schemaRevision: 1;
  readonly decisionId: string;
  readonly target:
    | {
        kind: "run";
        runId: string;
        revision: number;
        actionId: string;
        nodeId: string | null;
        cycleId: string | null;
        attemptId: string | null;
        execution: WorkflowContinuation["execution"];
      }
    | {
        kind: "workflow";
        workflowVersionId: string;
        revision: number;
        gate: string;
      };
  readonly bindingHash: string;
  readonly policyRevision: string;
  readonly requiredAuthorities: readonly string[];
  readonly reviewer: { subject: string; authorities: readonly string[] };
  readonly answer: WorkflowGateAnswer;
  readonly evidence: Readonly<Record<string, string>>;
  readonly expiresAt: string;
  readonly confirmationHash: string;
}

export interface HumanDecision extends HumanDecisionPreview {
  readonly attestation: {
    readonly actorId: string;
    readonly requestId: string;
    readonly auditRequestId: string;
    readonly acceptedAt: string;
    readonly targetId: string;
    readonly hash: string;
  };
}

export interface RunDecisionPreview {
  gateId: string;
  bindingHash: string;
  submission: WorkflowDecisionSubmission;
  confirmationHash: string;
  decision: HumanDecisionPreview;
}

export function previewHumanDecision(
  input: Omit<HumanDecisionPreview, "schemaRevision" | "confirmationHash">,
): HumanDecisionPreview {
  const body = { schemaRevision: 1 as const, ...structuredClone(input) };
  if (
    Buffer.byteLength(canonicalJson(body.answer)) > 16384 ||
    (body.answer.rationale?.length ?? 0) > 4096 ||
    Object.keys(body.answer.inputs ?? {}).length > 128
  )
    throw new Error("Human decision exceeds answer limits");
  if (
    !body.reviewer.subject ||
    !body.requiredAuthorities.length ||
    body.requiredAuthorities.some(
      (authority) => !body.reviewer.authorities.includes(authority),
    )
  )
    throw new Error("Missing human decision authority");
  return { ...body, confirmationHash: canonicalHash(body) };
}

export function validateHumanDecision(
  decision: HumanDecision,
  expected: HumanDecisionPreview,
  now: Date,
) {
  const { attestation, ...preview } = decision;
  const { hash, ...identity } = attestation;
  const accepted = Date.parse(identity.acceptedAt);
  const expiry = Date.parse(expected.expiresAt);
  if (
    canonicalHash(preview) !== canonicalHash(expected) ||
    !identity.requestId ||
    !identity.auditRequestId ||
    !identity.targetId ||
    identity.actorId !== expected.reviewer.subject ||
    !Number.isFinite(accepted) ||
    !Number.isFinite(expiry) ||
    accepted >= expiry ||
    now.getTime() >= expiry ||
    canonicalHash({
      confirmationHash: expected.confirmationHash,
      ...identity,
    }) !== hash
  )
    throw new Error("Stale or invalid human decision");
}

export function workflowGateEvidence(current: WorkflowContinuation) {
  return canonicalHash({
    phaseEntry: current.phaseEntry ?? null,
    artifacts: current.currentArtifactVersions,
    selections: current.artifactSelections,
    verification: current.verificationReceipts,
    snapshots: current.contentSnapshots,
  });
}

export function previewRunDecision(
  current: WorkflowContinuation,
  gateId: string,
  answer: WorkflowGateAnswer,
  reviewer: NonNullable<WorkflowDecisionSubmission["reviewer"]>,
  expiresAt: string,
): RunDecisionPreview {
  const submission = prepareWorkflowGateAnswer(current, answer, reviewer);
  const binding = workflowGateBinding(current);
  const bindingHash = canonicalHash(binding);
  const action = current.pendingAction!;
  const authorities = action.reviewer?.authorities;
  const requiredAuthorities = authorities?.length
    ? [...authorities].sort()
    : ["operator"];
  const decision = previewHumanDecision({
    decisionId: gateId,
    bindingHash,
    expiresAt,
    answer,
    reviewer,
    requiredAuthorities,
    target: {
      kind: "run",
      runId: current.runId,
      actionId: action.id,
      revision: current.revision,
      nodeId: current.currentNode,
      cycleId: current.cycleId,
      attemptId: current.attemptId,
      execution: current.execution,
    },
    policyRevision: canonicalHash({
      version: 1,
      requiredAuthorities,
      subjects: [...(action.reviewer?.subjects ?? [])].sort(),
    }),
    evidence: {
      scope: canonicalHash(action.scope ?? null),
      plan: canonicalHash(action.finalization ?? null),
      repair: canonicalHash(action.repair ?? null),
      evidenceHash: workflowGateEvidence(current),
      submission: canonicalHash(submission),
    },
  });
  return {
    gateId,
    bindingHash,
    submission,
    confirmationHash: decision.confirmationHash,
    decision,
  };
}

import { measured, instrument } from "../telemetry.js";
export function createWorkflowRuntime(
  ...options: Parameters<typeof localRuntime>
): WorkflowRuntime {
  const runtime = localRuntime(...options);
  return {
    ...runtime,
    start: (options) =>
      measured(
        {
          area: options.handoff ? "admission" : "runtime",
          operation: "start",
          run:
            "location" in options && options.location.kind === "standalone"
              ? options.location.runId
              : undefined,
        },
        () => runtime.start(options),
      ),
    resume: instrument("runtime", "resume", runtime.resume),
    recover: instrument("recovery", "recover", runtime.recover),
    readReport: instrument("runtime", "report", runtime.readReport),
    submit(target, submission, delivery) {
      return measured(
        {
          area: delivery ? "delivery" : "runtime",
          operation: "submit",
          decision: delivery?.decisionId,
          delivery: submission.actionId,
          ageMs: delivery
            ? Date.now() - Date.parse(delivery.attestation.acceptedAt)
            : undefined,
          run:
            typeof target === "object" && "runId" in target
              ? target.runId
              : undefined,
        },
        async () => {
          if (delivery !== undefined) {
            const current = await runtime.inspect(target);
            if (
              !current ||
              submission.kind !== "decision" ||
              !submission.reviewer ||
              delivery.decisionId !== delivery.attestation.targetId
            )
              throw new Error("Invalid human decision delivery");
            const expected = previewRunDecision(
              current,
              delivery.decisionId,
              delivery.answer,
              submission.reviewer,
              delivery.expiresAt,
            );
            validateHumanDecision(delivery, expected.decision, new Date());
            if (
              canonicalHash(expected.submission) !== canonicalHash(submission)
            )
              throw new Error("Human decision does not match submission");
          }
          return runtime.submit(target, submission);
        },
        (value) => (value.disposition === "blocked" ? "blocked" : "returned"),
      );
    },
  };
}
