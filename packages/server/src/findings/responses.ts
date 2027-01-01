import { canonicalHash, projectWorkingDossier } from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import type { ServiceDependencies } from "../dependencies.js";
import { RequestError } from "../http/errors.js";
import {
  auditJob,
  finishInbox,
  type DraftingActor,
  type DraftingJobRow,
} from "../drafting/jobs.js";
import type { ServiceConfig } from "../config.js";
import { createRound, saveQuestion } from "../questionnaire/store.js";
import { listWorkflowBindings } from "../workflows.js";
import {
  findingFieldId,
  findingPrompt,
  questionHistory,
  selectQuestion,
} from "../finding-questions.js";
import { reconcileDossier } from "../dossier.js";
import { readWorkingRevision } from "../working-dossier-store.js";
import { workingDossierBasis } from "../working-dossier.js";
import { dispatchFindingWork, group } from "./dispatch.js";
import { readFindings } from "./reads.js";
import { event, ids } from "./shared.js";
import { checkedDisposition } from "./types.js";

export async function recordFindingResponse(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  entry: { findingId: string; observationId: string },
  response: unknown,
  text: unknown,
  view: Awaited<ReturnType<typeof readFindings>>,
) {
  const versionId = job.workflow_version_id;
  const observation = view.observations.find(
    (report) =>
      report.id === entry.observationId &&
      report.job_id === job.id &&
      report.current,
  );
  const item = view.findings.find(
    (finding) => finding.id === entry.findingId && !finding.dismissal,
  );
  if (!item || !observation?.finding_ids.includes(item.id))
    throw new RequestError(
      409,
      "This finding changed. Read the current job assessment.",
    );
  if (response !== "answer" && response !== "defer" && response !== "instruct")
    throw new RequestError(
      400,
      "Choose an answer, a manual deferral, or an instruction.",
    );
  const { disposition, question } = findingPrompt(observation.finding, item);
  if (response !== "instruct" && disposition?.route !== "question")
    throw new RequestError(400, "Choose a human question to answer or defer.");
  if (
    response !== "defer" &&
    (typeof text !== "string" || !text.trim() || text.length > 20000)
  )
    throw new RequestError(
      400,
      "Supply the Engineer's exact answer or instruction.",
    );
  const payload = {
    sequence: item.revision + 1,
    fieldId: findingFieldId(disposition?.target),
    pinsHash:
      job.context_bundle.authoring?.plan.semanticDossier?.workingDossier
        ?.pinsHash ?? null,
    question,
    action: response,
    text: response === "defer" ? null : text,
    observationId: observation.id,
    jobId: job.id,
    workRevision: item.work_revision,
  };
  await tx.query(
    "update authoring_findings set revision=revision+1 where id=$1",
    [item.id],
  );
  const eventId = await event(tx, deps, actor, item.id, "agent-conversation", {
    ...payload,
    questionSource: item.reviewed ? "review" : "observation",
  });
  if (response !== "instruct") {
    const { reply } = questionHistory(item, question, view);
    if (
      reply?.action === "answer" &&
      Object.values(
        (await readWorkingRevision(tx, versionId))?.content.fields ?? {},
      ).some((field) => field.chatAnswerId === reply.id)
    )
      await reconcileDossier(tx, deps, actor, versionId);
  }
  return { id: eventId, findingId: item.id, ...payload };
}

export async function findingCommand(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  workflowId: string,
  versionId: string,
  value: Record<string, unknown>,
  config: ServiceConfig,
) {
  const request = value.requestId;
  if (
    value.confirmed !== true ||
    typeof request !== "string" ||
    !/^[a-zA-Z0-9._-]{1,100}$/.test(request)
  )
    throw new RequestError(400, "Confirm the finding action with a request ID");
  const inputHash = canonicalHash(value);
  const replay = (
    await tx.query<{ input_hash: string; response: unknown }>(
      "select input_hash,response from finding_requests where workflow_version_id=$1 and person_id=$2 and request_id=$3",
      [versionId, actor.personId, request],
    )
  ).rows[0];
  if (replay) {
    if (replay.input_hash !== inputHash)
      throw new RequestError(
        409,
        "This request ID was used for another finding action",
      );
    return replay.response;
  }
  const view = await readFindings(tx, versionId);
  if (value.hash !== view.hash)
    throw new RequestError(
      409,
      "The findings changed. Reload before confirming.",
    );
  let response: unknown;
  if (value.action === "group") {
    const id = await group(
      tx,
      deps,
      actor,
      versionId,
      ids(value.observationIds),
      checkedDisposition(value.disposition),
      view,
      typeof value.findingId === "string" ? value.findingId : undefined,
    );
    response = { findingId: id };
  } else if (value.action === "dismiss" || value.action === "reopen") {
    if (
      typeof value.reason !== "string" ||
      !value.reason.trim() ||
      value.reason.length > 4000
    )
      throw new RequestError(400, "Supply a reason");
    const item = view.findings.find((f) => f.id === value.findingId);
    if (!item) throw new RequestError(404, "Unknown finding");
    await tx.query(
      "update authoring_findings set dismissal=$2,reviewed=true,verified_hash=null,adopted_hash=null,candidate_source_hash=null,work_revision=work_revision+1,revision=revision+1 where id=$1",
      [item.id, value.action === "dismiss" ? value.reason : null],
    );
    await event(tx, deps, actor, item.id, value.action, value.reason);
    response = { findingId: item.id };
  } else if (value.action === "cancel-grouping") {
    const prior = view.work.find(
      (job) => job.id === value.jobId && job.kind === "draft-dispositions",
    );
    if (!prior) throw new RequestError(404, "Unknown grouping job");
    const cancelled = (
      await tx.query<DraftingJobRow>(
        "update drafting_jobs set status='cancelled',revision=revision+1,updated_at=$2 where id=$1 and status='queued' and revision=$3 returning *",
        [prior.id, deps.clock.now(), prior.revision],
      )
    ).rows[0];
    if (!cancelled)
      throw new RequestError(
        409,
        "Only a waiting grouping job can be cancelled. Refresh its status.",
      );
    await finishInbox(tx, deps, cancelled.id);
    await auditJob(
      tx,
      deps,
      actor,
      cancelled,
      "cancelled",
      prior.revision,
      "Engineer cancelled the waiting grouping job",
    );
    response = { jobId: cancelled.id };
  } else if (value.action === "supersede-plan") {
    const prior = view.existingRepairs.find(
      (job) => job.id === value.jobId && job.status !== "claimed",
    );
    if (!prior)
      throw new RequestError(
        409,
        "Choose an available wave repair after its drafting session finishes",
      );
    const job = (
      await tx.query<DraftingJobRow>(
        "update drafting_jobs set status='cancelled',superseded_by_findings=true,revision=revision+1,updated_at=$2 where id=$1 returning *",
        [prior.id, deps.clock.now()],
      )
    ).rows[0]!;
    await finishInbox(tx, deps, job.id);
    await auditJob(
      tx,
      deps,
      actor,
      job,
      "cancelled",
      prior.revision,
      "Engineer chose individual finding assignments",
    );
    response = { jobId: job.id };
  } else if (value.action === "ask-expert") {
    const item = view.findings.find((f) => f.id === value.findingId);
    if (!item || !("questionChoices" in item) || !item.disposition)
      throw new RequestError(
        409,
        "Choose a current finding that asks for a human decision",
      );
    const choice = selectQuestion(item.questionChoices, value);
    const prior = view.questions.find(
      (q) => q.questionId === choice.questionId,
    );
    if (prior)
      response = {
        findingId: prior.findingId,
        roundId: prior.roundId,
        questionId: prior.questionId,
        workRevision: prior.workRevision,
      };
    else {
      const basis = await workingDossierBasis(tx, versionId);
      const content = basis.revision?.content;
      const field =
        content &&
        projectWorkingDossier(content, basis.pins, []).fields.find(
          (candidate) => candidate.id === choice.fieldId,
        );
      const bindings = await listWorkflowBindings(tx, workflowId);
      const role = bindings.some((binding) => binding.role === "Field expert")
        ? "Field expert"
        : bindings.some((binding) => binding.role === "Engineer")
          ? "Engineer"
          : "Workflow owner";
      const round = await createRound(
        tx,
        deps,
        actor,
        versionId,
        choice.question.slice(0, 200),
      );
      const question = await saveQuestion(
        tx,
        deps,
        actor,
        versionId,
        round.id,
        {
          text: choice.question,
          rationale: choice.authority,
          topic: field?.topic ?? "scope",
          targets: [
            field
              ? { kind: "field", id: field.id }
              : { kind: "workflow", id: "workflow" },
          ],
          evidence: [],
          assignees: [{ kind: "role", role }],
          priority: 100,
        },
      );
      response = {
        findingId: item.id,
        roundId: round.id,
        questionId: question.id,
        workRevision: item.work_revision,
      };
      await event(tx, deps, actor, item.id, "question-drafted", response);
    }
  } else if (value.action === "dispatch") {
    response = await dispatchFindingWork(
      tx,
      deps,
      actor,
      workflowId,
      versionId,
      value,
      view,
      config,
    );
  } else throw new RequestError(400, "Unknown finding action");
  await tx.query("insert into finding_requests values($1,$2,$3,$4,$5)", [
    versionId,
    actor.personId,
    request,
    inputHash,
    JSON.stringify(response),
  ]);
  return response;
}
