import { attestDecision, decisionWindow } from "./human-decisions.js";
import { records } from "./records.js";
import {
  canonicalHash,
  type WorkflowReviewerPolicy,
} from "@realityjunky/badger";
import {
  previewRunDecision,
  type HumanDecision,
  workflowGateBinding,
  workflowGateEvidence,
  workflowGatePolicy,
  parseWorkflowFinalizationPreview,
  type WorkflowContinuation,
  type WorkflowGateAnswer,
} from "@realityjunky/badger/workflow-runtime";
import type { Queryable } from "./database/database.js";
import type { ServiceDependencies } from "./dependencies.js";
import type { Person } from "./people.js";
import { readPersonById } from "./people.js";
import { publishedProtocol, readPublishedPackage } from "./publications.js";
import { RequestError } from "./http/errors.js";
import { type WriteContext } from "./audit.js";

export interface RunGateRow {
  id: string;
  run_id: string;
  workflow_version_id: string;
  binding_hash: string;
  context: WorkflowContinuation;
  policy: WorkflowReviewerPolicy;
  state: "open" | "answered" | "superseded";
  created_at: Date | string;
}
const AUTHORITIES: Record<string, string[]> = {
  "Workflow owner": ["workflow-owner", "reviewer"],
  Engineer: ["engineer"],
  "Field expert": ["field-expert"],
  Operator: ["operator"],
};

function attestRoles(
  roles: string[],
  policy: WorkflowReviewerPolicy,
  subject?: string,
) {
  const authorities = [
    ...new Set(roles.flatMap((role) => AUTHORITIES[role] ?? [])),
  ].sort();
  const required = policy.authorities?.length
    ? policy.authorities
    : ["operator"];
  if (
    authorities.length === 0 ||
    required.some((authority) => !authorities.includes(authority)) ||
    (policy.subjects?.length &&
      (subject === undefined || !policy.subjects.includes(subject)))
  )
    return null;
  return { subject, authorities };
}

/** Only Badger's current workflow roles confer a review authority. Subjects are
 * stable Badger person IDs, never an email or a provider's unscoped subject. */
export async function runGateReviewer(
  tx: Queryable,
  workflowId: string,
  person: Person,
  policy: WorkflowReviewerPolicy,
) {
  if (person.status !== "active") return null;
  const roles = await tx.query<{ role: string }>(
    "select role from role_bindings where workflow_id=$1 and person_id=$2",
    [workflowId, person.id],
  );
  const reviewer = attestRoles(
    roles.rows.map(({ role }) => role),
    policy,
    person.id,
  );
  return reviewer === null ? null : { ...reviewer, subject: person.id };
}

export async function eligibleRunGateInvitation(
  tx: Queryable,
  gateId: string,
  bindingId: string,
) {
  const row = (
    await tx.query<{ policy: WorkflowReviewerPolicy; roles: string[] }>(
      `select g.policy,array_agg(distinct roles.role) as roles from run_gates g
     join workflow_runs r on r.id=g.run_id join role_bindings binding on binding.id=$2 and binding.workflow_id=r.workflow_id
     join role_bindings roles on roles.workflow_id=r.workflow_id and roles.person_id is null and lower(roles.email)=lower(binding.email)
     where g.id=$1 and g.state='open' and binding.person_id is null group by g.policy`,
      [gateId, bindingId],
    )
  ).rows[0];
  return row !== undefined && attestRoles(row.roles, row.policy) !== null;
}

export async function eligibleRunGateRecipient(
  tx: Queryable,
  gateId: string,
  person: Person,
) {
  const row = (
    await tx.query<RunGateRow & { workflow_id: string }>(
      "select g.*,r.workflow_id from run_gates g join workflow_runs r on r.id=g.run_id where g.id=$1",
      [gateId],
    )
  ).rows[0];
  return (
    row?.state === "open" &&
    (await runGateReviewer(tx, row.workflow_id, person, row.policy)) !== null
  );
}

/** Only a Run's most recent gate can be open or deliver its answer. */
export async function latestRunGate(tx: Queryable, runId: string) {
  return (
    await tx.query<{
      context: WorkflowContinuation;
      binding_hash: string;
      state: RunGateRow["state"];
      created_at: Date | string;
      answer: { decision?: HumanDecision } | null;
    }>(
      "select g.context,g.binding_hash,g.state,g.created_at,a.answer from run_gates g left join run_gate_answers a on a.gate_id=g.id where g.run_id=$1 order by g.created_at desc,g.id desc limit 1",
      [runId],
    )
  ).rows[0];
}

/** Called while the reporting transaction holds the Run row lock. */
export async function syncRunGate(
  tx: Queryable,
  deps: ServiceDependencies,
  run: {
    id: string;
    workflow_id: string;
    publication_id: string;
    package_hash: string;
  },
  current: WorkflowContinuation,
) {
  if (current.finalizationPending) {
    const closed = await tx.query<{ id: string }>(
      "update run_gates set state='superseded' where run_id=$1 and state='open' returning id",
      [run.id],
    );
    for (const gate of closed.rows) await closeRunGateInbox(tx, deps, gate.id);
    return;
  }
  const action = current.pendingAction;
  if (
    current.finalizationPreviewRef &&
    (current.finalizationPreviewRef.planHash !==
      current.finalizationPreview?.planHash ||
      current.finalizationPreviewRef.operationCount !==
        current.finalizationPreview?.operations.length)
  )
    throw new RequestError(
      400,
      "The exact finalization preview is required for its snapshot reference",
    );
  if (action?.finalization) {
    try {
      const preview = parseWorkflowFinalizationPreview(
        current.finalizationPreview,
      );
      if (
        preview.planHash !== action.finalization.planHash ||
        preview.runId !== current.runId ||
        canonicalHash(preview.execution) !== canonicalHash(current.execution)
      )
        throw new Error("The finalization preview does not bind this Run gate");
    } catch (error) {
      throw new RequestError(
        400,
        error instanceof Error ? error.message : "Invalid finalization preview",
      );
    }
  }
  const bindingHash = canonicalHash(workflowGateBinding(current));
  const closed = await tx.query<{ id: string }>(
    "update run_gates set state='superseded' where run_id=$1 and state='open' and binding_hash<>$2 returning id",
    [run.id, bindingHash],
  );
  for (const gate of closed.rows) await closeRunGateInbox(tx, deps, gate.id);
  if (action?.type !== "ask_user" || !action.decisionId) return;
  // A binding can recur, as when an edited finalization target is restored. Its
  // open gate, or its answer awaiting delivery, stays current; otherwise it gets
  // a fresh gate, so an earlier gate's answer is never delivered.
  const latest = await latestRunGate(tx, run.id);
  if (
    latest?.binding_hash === bindingHash &&
    latest.state !== "superseded" &&
    workflowGateEvidence(latest.context) === workflowGateEvidence(current) &&
    (!latest.answer?.decision ||
      Date.parse(latest.answer.decision.expiresAt) > deps.clock.now().getTime())
  )
    return;
  if (latest?.state === "open" && latest.binding_hash === bindingHash) {
    const stale = await tx.query<{ id: string }>(
      "update run_gates set state='superseded' where run_id=$1 and state='open' returning id",
      [run.id],
    );
    for (const row of stale.rows) await closeRunGateInbox(tx, deps, row.id);
  }
  const published = await readPublishedPackage(
    tx,
    run.workflow_id,
    run.publication_id,
    run.package_hash,
  );
  const protocol = publishedProtocol(published.snapshot);
  const policy = workflowGatePolicy(protocol, current);
  // The published package's policy for the reported node and action must equal
  // the reviewer policy in the report. Which policy applies follows the report's
  // action, so a dishonest report can route the gate to the wrong people; it
  // cannot sign off, because WorkflowRuntime checks the answer's attestation
  // against its own pending action when the MCP delivers it.
  const normalized = (value: WorkflowReviewerPolicy) => ({
    subjects: [...(value.subjects ?? [])].sort(),
    authorities: [...(value.authorities ?? [])].sort(),
  });
  if (
    canonicalHash(normalized(policy)) !==
    canonicalHash(normalized(action.reviewer ?? {}))
  )
    throw new RequestError(
      409,
      "The reported gate reviewer policy differs from the published package",
    );
  const id = deps.ids.next();
  // A new gate always sorts after the Run's latest one, even if the clock
  // stepped back, so the most recent gate is never ambiguous.
  const after = latest ? new Date(latest.created_at).getTime() + 1 : 0;
  await tx.query(
    "insert into run_gates(id,run_id,workflow_version_id,binding_hash,context,policy,state,created_at) values($1,$2,$3,$4,$5::jsonb,$6::jsonb,'open',$7)",
    [
      id,
      run.id,
      published.publication.workflowVersionId,
      bindingHash,
      JSON.stringify(current),
      JSON.stringify(policy),
      new Date(Math.max(deps.clock.now().getTime(), after)),
    ],
  );
  const transaction = records(tx, deps);
  const people = await tx.query<{ person_id: string }>(
    "select distinct person_id from role_bindings where workflow_id=$1 and person_id is not null",
    [run.workflow_id],
  );
  for (const { person_id } of people.rows) {
    const person = await readPersonById(tx, person_id);
    if (person && (await runGateReviewer(tx, run.workflow_id, person, policy)))
      await transaction.notify(published.publication.workflowVersionId, id, {
        kind: "gate-ready",
        reviewer: { personId: person.id },
      });
  }
  const invitations = await tx.query<{ binding_id: string; roles: string[] }>(
    "select min(id) as binding_id,array_agg(distinct role) as roles from role_bindings where workflow_id=$1 and person_id is null group by lower(email)",
    [run.workflow_id],
  );
  for (const invitation of invitations.rows) {
    if (attestRoles(invitation.roles, policy) === null) continue;
    await transaction.notify(published.publication.workflowVersionId, id, {
      kind: "gate-ready",
      reviewer: { bindingId: invitation.binding_id },
    });
  }
}

async function closeRunGateInbox(
  tx: Queryable,
  deps: ServiceDependencies,
  gateId: string,
) {
  await tx.query(
    "update inbox_items set state='done',revision=revision+1,updated_at=$2 where run_gate_id=$1 and state<>'done'",
    [gateId, deps.clock.now()],
  );
}

export async function previewRunGateAnswer(
  tx: Queryable,
  workflowId: string,
  gate: RunGateRow,
  person: Person,
  answer: WorkflowGateAnswer,
  now: Date,
  confirmationHash?: unknown,
) {
  const reviewer = await runGateReviewer(tx, workflowId, person, gate.policy);
  if (!reviewer)
    throw new RequestError(
      403,
      "This person does not hold the gate's required authority",
    );
  try {
    const build = (previous = false) =>
      previewRunDecision(
        gate.context,
        gate.id,
        answer,
        reviewer,
        decisionWindow(now, previous),
      );
    const preview = build();
    return confirmationHash && confirmationHash !== preview.confirmationHash
      ? build(true)
      : preview;
  } catch (error) {
    throw new RequestError(
      400,
      error instanceof Error ? error.message : "Invalid gate answer",
    );
  }
}

export async function answerRunGate(
  tx: Queryable,
  deps: ServiceDependencies,
  context: WriteContext,
  gate: RunGateRow,
  preview: Awaited<ReturnType<typeof previewRunGateAnswer>>,
  requestId: string,
) {
  const now = deps.clock.now();
  const answer = {
    decision: attestDecision(
      preview.decision,
      context,
      gate.id,
      requestId,
      now,
    ),
    gateId: gate.id,
    actorId: context.personId,
    answeredAt: now.toISOString(),
    bindingHash: gate.binding_hash,
    submission: preview.submission,
  };
  const inserted = await tx.query(
    "insert into run_gate_answers(gate_id,actor_id,request_id,confirmation_hash,answer,answered_at) values($1,$2,$3,$4,$5::jsonb,$6) on conflict do nothing returning gate_id",
    [
      gate.id,
      context.personId,
      requestId,
      preview.confirmationHash,
      JSON.stringify(answer),
      deps.clock.now(),
    ],
  );
  if (inserted.rowCount === 0)
    throw new RequestError(
      409,
      "This gate or request ID already has an answer",
    );
  await tx.query("update run_gates set state='answered' where id=$1", [
    gate.id,
  ]);
  await closeRunGateInbox(tx, deps, gate.id);
  await records(tx, deps).audit({
    actor: { personId: context.personId, credential: context.credential },
    channel: context.channel,
    action: "run_gate.answered",
    target: { type: "run_gate", id: gate.id },
    before: { revision: null, hash: gate.binding_hash },
    after: { revision: 1, hash: preview.confirmationHash },
    reason: preview.submission.rationale ?? null,
    requestId: context.requestId,
  });
  return { answer };
}
