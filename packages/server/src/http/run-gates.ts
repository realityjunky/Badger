import {
  previewRunDecision,
  validateHumanDecision,
  type HumanDecision,
} from "@realityjunky/badger/workflow-runtime";
import { canonicalHash } from "@realityjunky/badger";
import {
  workflowGateBinding,
  workflowGateEvidence,
  type WorkflowContinuation,
  type WorkflowGateAnswer,
  type WorkflowDecisionSubmission,
} from "@realityjunky/badger/workflow-runtime";
import type { Queryable } from "../database/database.js";
import {
  answerRunGate,
  latestRunGate,
  previewRunGateAnswer,
  runGateReviewer,
  type RunGateRow,
} from "../run-gates.js";
import { fields } from "../questionnaire/model.js";
import type { AuthorizedRequest } from "./authorized-request.js";
import { RequestError } from "./errors.js";

import { observe } from "@realityjunky/badger/telemetry";
export async function handleRunGates(
  input: AuthorizedRequest,
  tx: Queryable,
  run: {
    id: string;
    workflow_id: string;
    continuation: WorkflowContinuation | null;
  },
  gateId: string | undefined,
  action: string | undefined,
  body: Record<string, unknown>,
) {
  const gates = (
    await tx.query<RunGateRow & { answer: unknown }>(
      "select g.*,a.answer from run_gates g left join run_gate_answers a on a.gate_id=g.id where g.run_id=$1 and ($2::text is null or g.id=$2) order by g.created_at desc,g.id desc limit 100",
      [run.id, gateId ?? null],
    )
  ).rows;
  if (!action) {
    const result = [];
    for (const gate of gates)
      result.push({
        id: gate.id,
        state: gate.state,
        createdAt: new Date(gate.created_at).toISOString(),
        bindingHash: gate.binding_hash,
        revision: gate.context.revision,
        actionId: gate.context.pendingAction!.id,
        pendingAction: gate.context.pendingAction,
        // Only a finalization confirmation carries a preview that was checked
        // against its pending plan when the gate opened.
        finalizationPreview: gate.context.pendingAction?.finalization
          ? (gate.context.finalizationPreview ?? null)
          : null,
        policy: gate.policy,
        answer: gate.answer,
        canAnswer:
          input.access.tokenScopes === undefined &&
          gate.state === "open" &&
          (await runGateReviewer(
            tx,
            run.workflow_id,
            input.person,
            gate.policy,
          )) !== null,
      });
    for (const gate of gates)
      if (gate.state === "open")
        observe({
          area: "gate",
          outcome: "pending",
          gate: gate.id,
          run: run.id,
          ageMs:
            input.dependencies.clock.now().getTime() -
            new Date(gate.created_at).getTime(),
        });
    return { gates: result };
  }
  if (input.access.tokenScopes !== undefined)
    throw new RequestError(
      403,
      "Only a signed-in person may answer a Run gate",
    );
  const gate = gates.find((gate) => gate.id === gateId);
  if (!gate) throw new RequestError(404, "No such Run gate");
  fields(
    body,
    action === "preview"
      ? ["choiceId", "inputs", "rationale"]
      : [
          "choiceId",
          "inputs",
          "rationale",
          "confirmed",
          "confirmationHash",
          "requestId",
        ],
  );
  const answer = Object.fromEntries(
    Object.entries(body).filter(([key]) =>
      ["choiceId", "inputs", "rationale"].includes(key),
    ),
  ) as unknown as WorkflowGateAnswer;
  if (action === "answer") {
    if (
      body.confirmed !== true ||
      typeof body.confirmationHash !== "string" ||
      typeof body.requestId !== "string" ||
      !/^[A-Za-z0-9._-]{1,100}$/u.test(body.requestId)
    )
      throw new RequestError(
        400,
        "Confirm the preview hash with a client requestId",
      );
    const previous = (
      await tx.query<{
        gate_id: string;
        confirmation_hash: string;
        answer: { submission: WorkflowDecisionSubmission };
      }>(
        "select gate_id,confirmation_hash,answer from run_gate_answers where actor_id=$1 and request_id=$2",
        [input.person.id, body.requestId],
      )
    ).rows[0];
    if (previous) {
      if (
        !(await runGateReviewer(tx, run.workflow_id, input.person, gate.policy))
      )
        throw new RequestError(403, "Reviewer authority is required");
      const submittedAnswer = Object.fromEntries(
        Object.entries(previous.answer.submission).filter(([key]) =>
          ["choiceId", "inputs", "rationale"].includes(key),
        ),
      );
      if (
        previous.gate_id !== gate.id ||
        previous.confirmation_hash !== body.confirmationHash ||
        canonicalHash(submittedAnswer) !== canonicalHash(answer)
      )
        throw new RequestError(
          409,
          "The request ID already binds a different answer",
        );
      return { answer: previous.answer };
    }
  }
  const preview = await previewRunGateAnswer(
    tx,
    run.workflow_id,
    gate,
    input.person,
    answer,
    input.dependencies.clock.now(),
    body.confirmationHash,
  );
  if (action === "answer" && preview.confirmationHash !== body.confirmationHash)
    throw new RequestError(409, "The answer changed; review it again");
  if (
    gate.state !== "open" ||
    preview.bindingHash !== gate.binding_hash ||
    !run.continuation ||
    workflowGateEvidence(gate.context) !==
      workflowGateEvidence(run.continuation) ||
    canonicalHash(workflowGateBinding(run.continuation)) !== gate.binding_hash
  )
    throw new RequestError(409, "This gate is no longer waiting for an answer");
  return action === "preview"
    ? { preview }
    : answerRunGate(
        tx,
        input.dependencies,
        input.context,
        gate,
        preview,
        body.requestId as string,
      );
}

export async function readRunGateAnswer(
  tx: Queryable,
  run: { id: string; continuation: WorkflowContinuation | null },
  now: Date,
) {
  if (!run.continuation) return { answer: null };
  const latest = await latestRunGate(tx, run.id);
  if (
    latest?.state !== "answered" ||
    latest.binding_hash !== canonicalHash(workflowGateBinding(run.continuation))
  )
    return { answer: null };
  const answer = latest.answer as {
    gateId: string;
    actorId: string;
    decision?: HumanDecision;
    submission: WorkflowDecisionSubmission;
  } | null;
  if (answer?.decision) {
    const decision = answer.decision;
    if (Date.parse(decision.expiresAt) <= now.getTime())
      return { answer: null, refresh: true };
    if (!answer.submission.reviewer) return { answer: null };
    try {
      const expected = previewRunDecision(
        run.continuation,
        answer.gateId,
        decision.answer,
        answer.submission.reviewer,
        decision.expiresAt,
      );
      validateHumanDecision(decision, expected.decision, now);
      if (
        decision.attestation.actorId !== answer.actorId ||
        canonicalHash(expected.submission) !== canonicalHash(answer.submission)
      )
        return { answer: null };
    } catch {
      return { answer: null };
    }
  }
  return { answer };
}
