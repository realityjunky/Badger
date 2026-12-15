import { assessDraft } from "../drafting/assessment.js";
import { respondToFinding } from "../drafting/interaction.js";
import {
  isAuthoringJob,
  preparePrefixDraft,
  stageMappedDraft,
  reconcileAuthoringJobs,
  validateLaneResult,
} from "../authoring.js";
import { portableAuthoringHistory } from "../authoring-history.js";
import { createHash } from "node:crypto";
import {
  AuthoringAssemblyReviewError,
  canonicalHash,
} from "@realityjunky/badger";
import { publicKernelMessage } from "../proposals.js";
import {
  auditJob,
  claimDraftingJob,
  createDraftingJob,
  decideDraftingJob,
  deletePlanDraft,
  draftingTarget,
  finishDraftingJob,
  finishInbox,
  isQuestionnaireDraftingJob,
  jobDecisionPreview,
  publicDraftingJob,
  reconcileDraftingJobs,
  releaseDraftingJob,
  renewDraftingJob,
  requireLease,
  submitDraftingJob,
  type DraftingActor,
} from "../drafting/jobs.js";
import { saveDraftingReview } from "../drafting/reviews.js";
import { reviewPlanReconciliation } from "../drafting/plan-reconciliation.js";
import {
  requestHistoricalPlanRepair,
  syncWavePlanRepairs,
} from "../drafting/wave-plan-repairs.js";
import { draftingSkills } from "../drafting/context.js";
import { draftingJobPrompt } from "../drafting/prompts.js";
import { prefixReuseReason } from "../drafting/prefix-reuse.js";
import { readVersion } from "../skills/library.js";
import { questionnaireCapabilities } from "../questionnaire/access.js";
import { fields, revisionInput, textInput } from "../questionnaire/model.js";
import { workflowCapabilities } from "../workflow-access.js";
import { readWorkflow, listWorkflowVersions } from "../workflows.js";
import type { AuthorizedRequest } from "./authorized-request.js";
import { readJsonBody } from "./body.js";
import { RequestError, objectInput } from "./errors.js";
import {
  DRAFT_SCHEMAS,
  draftResultFields,
  type DraftingKind,
} from "../drafting/schema.js";

const PATH =
  /^\/api\/v1\/workflows\/([^/]+)\/versions\/([^/]+)\/drafting-jobs(?:\/([^/]+)(?:\/(assessment|respond|prompt|claim|submit|finish|renew|release|review|review-claim|reconcile-plan|request-plan-repair|return-plan|accept-preview|accept|reject-preview|reject))?)?$/u;
const REQUEST_FIELDS: Record<DraftingKind, string[]> = {
  "implement-finding": [],
  "verify-finding": [],
  "draft-dispositions": [],
  "draft-questions": ["roundId"],
  "draft-follow-ups": ["roundId", "parentQuestionId"],
  "source-study": ["skillId"],
  "restate-answer": ["questionId"],
  "translate-question": ["questionId", "locale"],
  "import-open-questions": ["roundId", "skillId"],
  "draft-plan": [],
  "authoring-lane": [],
  "review-vote": [],
};
export function draftingJobMethods(path: string): string | null {
  const match = PATH.exec(path);
  if (!match) return null;
  if (!match[3]) return "GET, HEAD, POST";
  if (!match[4]) return "GET, HEAD, DELETE";
  return ["prompt", "assessment"].includes(match[4]) ? "GET, HEAD" : "POST";
}

export async function handleDraftingJobs(input: AuthorizedRequest) {
  const {
    database,
    dependencies: deps,
    context,
    access,
    person,
    request,
    reply,
    method,
  } = input;
  const [, rawWorkflow, rawVersion, rawId, action] = PATH.exec(input.path)!;
  const workflowId = decodeURIComponent(rawWorkflow!);
  const versionId = decodeURIComponent(rawVersion!);
  const id = rawId ? decodeURIComponent(rawId) : null;
  if (
    (action === "review" || action === "review-claim") &&
    context.credential.kind === "token"
  )
    throw new RequestError(
      403,
      "Only signed-in people review and edit suggestions in the dashboard",
    );
  // The service refuses a token request without a valid Agent host.
  const actor: DraftingActor = {
    ...context,
    agentHost:
      context.credential.kind === "token"
        ? (context.credential.agentHost ?? null)
        : null,
  };
  let body: Record<string, unknown> = {};
  if (method === "POST" || method === "DELETE") {
    const parsed = await readJsonBody(request, 1024 * 1024 + 16384);
    if (!parsed.ok)
      throw new RequestError(parsed.status ?? 400, parsed.message);
    body = objectInput(parsed.value);
  }
  // Serialize this person's replay keys before workflow locks, including
  // requests targeting different workflow versions on separate connections.
  const decisionCommit = action === "accept" || action === "reject";
  const result = await database.transaction(async (tx) => {
    if (decisionCommit)
      // FK checks in workflow-first writers take KEY SHARE on this row.
      // NO KEY UPDATE serializes replay keys without blocking those checks.
      await tx.query("select id from people where id = $1 for no key update", [
        person.id,
      ]);
    await tx.query("select id from workflows where id = $1 for no key update", [
      workflowId,
    ]);
    await tx.query(
      "select id from workflow_versions where id = $1 and workflow_id = $2 for no key update",
      [versionId, workflowId],
    );
    const workflow = await readWorkflow(tx, workflowId);
    if (
      !workflow ||
      !(await listWorkflowVersions(tx, workflowId)).some(
        (v) => v.id === versionId,
      )
    )
      throw new RequestError(404, "No such workflow version");
    const capabilities = await questionnaireCapabilities(
      tx,
      access,
      person,
      workflowId,
    );
    const workflowAccess = await workflowCapabilities(
      tx,
      access,
      person,
      workflow,
    );
    if (
      !workflowAccess.read ||
      !(capabilities.compose || capabilities.reviewSuggestions)
    )
      throw new RequestError(
        403,
        "Only this workflow's Engineer and Field experts review drafting suggestions",
      );
    const browserReviewAction =
      action === "review" ||
      action === "review-claim" ||
      (["finish", "renew", "release"].includes(action ?? "") &&
        context.credential.kind !== "token");
    if (
      (browserReviewAction && !capabilities.reviewSuggestions) ||
      (((action && !browserReviewAction) || (!id && method === "POST")) &&
        !capabilities.compose)
    )
      throw new RequestError(
        403,
        "Only this workflow's Engineer manages drafting jobs and decisions",
      );
    const { jobs, current } = await reconcileDraftingJobs(
      tx,
      deps,
      actor,
      workflowId,
      versionId,
      id &&
        (method === "GET" ||
          ["claim", "submit", "finish", "renew", "release"].includes(
            action ?? "",
          ))
        ? id
        : undefined,
    );
    if (capabilities.compose)
      await reconcileAuthoringJobs(
        tx,
        input.config,
        deps,
        actor,
        versionId,
        jobs,
      );
    const syncRepairs = () =>
      syncWavePlanRepairs(tx, deps, actor, versionId, current, jobs);
    if (capabilities.compose) await syncRepairs();
    if (!id) {
      if (method !== "POST") {
        const visible = capabilities.compose
          ? jobs
          : jobs.filter(isQuestionnaireDraftingJob);
        for (const job of visible)
          await auditJob(tx, deps, actor, job, "listed", null);
        return { status: 200, value: { jobs: visible.map(publicDraftingJob) } };
      }
      if (context.credential.kind === "token" || body.confirmed !== true)
        throw new RequestError(
          403,
          "A signed-in Engineer requests and confirms drafting",
        );
      if (
        typeof body.kind !== "string" ||
        (body.kind !== "draft-plan" && !Object.hasOwn(DRAFT_SCHEMAS, body.kind))
      )
        throw new RequestError(400, "Choose a supported drafting job kind");
      if (
        [
          "authoring-lane",
          "review-vote",
          "implement-finding",
          "verify-finding",
          "draft-dispositions",
        ].includes(body.kind)
      )
        throw new RequestError(
          400,
          "Request Authoring lanes from the Package stage",
        );
      fields(body, [
        "kind",
        "confirmed",
        ...REQUEST_FIELDS[body.kind as DraftingKind],
      ]);
      const parentQuestionId =
        body.kind === "draft-follow-ups"
          ? textInput(body.parentQuestionId, "parentQuestionId", 200)
          : null;
      if (
        body.kind !== "draft-follow-ups" &&
        body.parentQuestionId !== undefined
      )
        throw new RequestError(400, "Only follow-ups name a parent question");
      let locale: string | null = null;
      if (body.kind === "translate-question") {
        try {
          locale =
            Intl.getCanonicalLocales(
              textInput(body.locale, "locale", 100),
            )[0] ?? null;
        } catch {
          throw new RequestError(
            400,
            "Choose a valid translation language tag, such as en or zh-CN",
          );
        }
      }
      const job = await createDraftingJob(
        tx,
        deps,
        actor,
        versionId,
        {
          kind: body.kind as DraftingKind,
          roundId: [
            "draft-questions",
            "draft-follow-ups",
            "import-open-questions",
          ].includes(body.kind)
            ? textInput(body.roundId, "roundId", 200)
            : null,
          parentQuestionId,
          skillId: ["source-study", "import-open-questions"].includes(body.kind)
            ? textInput(body.skillId, "skillId", 200)
            : null,
          questionId: ["restate-answer", "translate-question"].includes(
            body.kind,
          )
            ? textInput(body.questionId, "questionId", 200)
            : null,
          locale,
        },
        current,
      );
      return { status: 201, value: { job: publicDraftingJob(job) } };
    }
    const job = jobs.find((j) => j.id === id);
    const requestId =
      decisionCommit && context.credential.kind !== "token"
        ? textInput(body.requestId, "requestId", 200)
        : null;
    const inputHash = requestId
      ? canonicalHash({ workflowId, versionId, jobId: id, action, body })
      : null;
    const previous = requestId
      ? (
          await tx.query<{
            job_id: string;
            input_hash: string;
            response: object;
          }>(
            "select job_id, input_hash, response from drafting_job_decisions where person_id = $1 and request_id = $2",
            [person.id, requestId],
          )
        ).rows[0]
      : undefined;
    // A deleted draft can still have a replayable decision receipt.
    if (previous && previous.job_id === id && previous.input_hash === inputHash)
      return { status: 200, value: previous.response };
    if (!job || (!capabilities.compose && !isQuestionnaireDraftingJob(job)))
      throw new RequestError(
        404,
        "No such drafting job in this workflow version",
      );
    // Return conflicts after committing reconciliation, so cancellation and
    // expiry survive the very request that discovers stale inputs or leases.
    const conflict = (message: string) => ({
      status: 409,
      value: {
        error: { code: "conflict", message },
        job: publicDraftingJob(job),
      },
    });
    if (action === "assessment")
      return {
        status: 200,
        value: { assessment: await assessDraft(tx, job, actor, input.blobs) },
      };
    if (action === "respond") {
      if (!capabilities.compose || context.credential.kind !== "token")
        throw new RequestError(
          403,
          "Only the workflow Engineer can act on a finding.",
        );
      return {
        status: 200,
        value: await respondToFinding(tx, input, actor, job, workflowId, body),
      };
    }
    if (job.staged && method === "POST")
      return conflict(
        "This draft is frozen in the release candidate. Rebuild to revise it.",
      );
    if (method === "DELETE") {
      if (!workflowAccess.editPlan)
        throw new RequestError(
          403,
          "Only a signed-in Engineer deletes plan drafts",
        );
      if (job.kind !== "draft-plan")
        throw new RequestError(400, "Only plan drafts can be deleted here");
      fields(body, ["revision", "confirmed"]);
      if (body.confirmed !== true)
        throw new RequestError(400, "Confirm deletion of the plan draft");
      if (revisionInput(body.revision) !== job.revision)
        return conflict("The plan draft changed. Reload before deleting it.");
      if (job.status === "claimed")
        return conflict(
          "Finish or release the active drafting session before deleting",
        );
      if (job.status === "accepted")
        return conflict("This draft was already accepted as a plan version");
      await deletePlanDraft(tx, deps, actor, job);
      return { status: 200, value: { deleted: true } };
    }
    if (!action) {
      await auditJob(tx, deps, actor, job, "viewed", null);
      return { status: 200, value: { job: publicDraftingJob(job) } };
    }
    if (action === "request-plan-repair" || action === "return-plan") {
      if (actor.credential.kind === "token" || !workflowAccess.editPlan)
        throw new RequestError(
          403,
          "Only a signed-in Engineer requests Plan repairs.",
        );
      fields(body, [
        "revision",
        "confirmed",
        ...(action === "return-plan" ? ["reason"] : []),
      ]);
      if (body.confirmed !== true)
        throw new RequestError(400, "Confirm the Plan repair request.");
      const revision = revisionInput(body.revision);
      if (action === "request-plan-repair") {
        if (revision !== job.revision)
          return conflict(
            "The source draft changed. Reopen it before requesting a repair.",
          );
        const repair = await requestHistoricalPlanRepair(
          tx,
          deps,
          actor,
          current,
          jobs,
          job,
        );
        return { status: 200, value: { job: publicDraftingJob(repair) } };
      }
      const reason = textInput(body.reason, "reason", 4000);
      if (
        job.repair_feedback?.revision === revision &&
        job.repair_feedback.reason === reason
      )
        return { status: 200, value: { job: publicDraftingJob(job) } };
      if (
        (!job.context_bundle.planRepair && !job.context_bundle.findingWork) ||
        job.status !== "submitted" ||
        revision !== job.revision
      )
        return conflict(
          "Review the current submitted Plan repair before returning it.",
        );
      const feedback = {
        revision,
        reason,
        resultHash: job.review_hash ?? job.result_hash,
      };
      const returned = (
        await tx.query<typeof job>(
          "update drafting_jobs set status='queued', revision=revision+1, repair_feedback=$2::jsonb, updated_at=$3 where id=$1 returning *",
          [job.id, JSON.stringify(feedback), deps.clock.now()],
        )
      ).rows[0]!;
      await finishInbox(tx, deps, job.id);
      await auditJob(tx, deps, actor, returned, "returned", revision, reason);
      return { status: 200, value: { job: publicDraftingJob(returned) } };
    }
    const successor =
      job.context_bundle.authoringFollowUp &&
      [...jobs]
        .reverse()
        .find(
          (candidate) =>
            candidate.context_bundle.planRepair?.recovery?.draftIds.includes(
              job.id,
            ) && candidate.status !== "cancelled",
        );
    if (
      successor &&
      ["claim", "accept-preview", "accept", "submit"].includes(action)
    )
      return conflict(
        "This lane draft was included in Plan repair " + successor.id + ".",
      );
    const historicalPlan =
      job.status === "cancelled" &&
      !!job.reconciliationHeadId &&
      ["reconcile-plan", "accept-preview", "accept"].includes(action);
    if (job.status === "cancelled" && !historicalPlan)
      return conflict("The job's inputs changed; request a new job");
    if (action === "reconcile-plan") {
      fields(body, ["revision", "headVersionId", "choices"]);
      if (actor.credential.kind === "token" || !workflowAccess.editPlan)
        throw new RequestError(
          403,
          "Only a signed-in Engineer reviews plan repairs",
        );
      if (
        (!historicalPlan && job.status !== "submitted") ||
        revisionInput(body.revision) !== job.revision
      )
        return conflict(
          "The draft changed. Reopen it against the current plan.",
        );
      const review = await reviewPlanReconciliation(tx, job, {
        headVersionId: body.headVersionId,
        choices: body.choices,
      });
      return { status: 200, value: review };
    }
    if (action === "prompt") {
      if (!["queued", "submitted"].includes(job.status))
        return conflict(
          "Only queued jobs or unclaimed suggestions can be dispatched to an Agent",
        );
      const preview = await preparePrefixDraft(tx, job, "preview");
      return { status: 200, value: await draftingJobPrompt(tx, preview) };
    }
    if (action === "review") {
      if (!isQuestionnaireDraftingJob(job))
        throw new RequestError(
          400,
          "Review edits are for questionnaire suggestions",
        );
      fields(body, ["revision", "result", "leaseId", "contextHash"]);
      if (job.status === "claimed" && job.lease_kind === "dashboard")
        requireLease(actor, job, body.leaseId, body.contextHash);
      else if (job.status !== "submitted" || body.leaseId !== undefined)
        return conflict(
          "This editing session ended or another editor holds the claim. Reopen the latest suggestions.",
        );
      if (
        revisionInput(body.revision) !== job.revision &&
        !(
          job.status === "claimed" &&
          revisionInput(body.revision) < job.revision &&
          body.result !== undefined &&
          canonicalHash(body.result) === (job.review_hash ?? job.result_hash)
        )
      )
        return conflict(
          "The suggestions changed. Reopen the review before saving your edits.",
        );
      const saved = await saveDraftingReview(
        tx,
        deps,
        actor,
        job,
        body.result,
        input.blobs,
      );
      return {
        status: 200,
        value: {
          job: publicDraftingJob(
            saved.status === "claimed"
              ? await renewDraftingJob(tx, deps, saved, true)
              : saved,
          ),
        },
      };
    }
    if (action === "review-claim") {
      fields(body, ["revision"]);
      if (
        !isQuestionnaireDraftingJob(job) ||
        job.status !== "submitted" ||
        revisionInput(body.revision) !== job.revision
      )
        return conflict(
          "Read the latest unclaimed suggestions before starting an editing session",
        );
      const claimed = await claimDraftingJob(tx, deps, actor, job, "dashboard");
      const publicJob = publicDraftingJob(claimed);
      return {
        status: 200,
        value: {
          job: {
            ...publicJob,
            lease: { ...publicJob.lease, id: claimed.lease_id! },
          },
        },
      };
    }
    if (action === "claim") {
      fields(body, ["revision"]);
      if (
        !["queued", "submitted"].includes(job.status) ||
        revisionInput(body.revision) !== job.revision
      )
        return conflict(
          "Read the current queued job or unclaimed suggestions before claiming",
        );
      if (isAuthoringJob(job) && !job.context_bundle.authoring)
        throw new RequestError(409, "The Authoring job has no bounded inputs");
      // Only the Skills this kind reads travel. Any two Skill versions within
      // the upload limit fit, such as a producer and its consumer.
      const skills = draftingSkills(job.context_bundle, draftingTarget(job));
      const versions = [];
      let bytes = 0;
      for (const pin of skills) {
        const version = await readVersion(tx, pin.skillId, pin.hash);
        for (const file of version.inventory) bytes += file.bytes;
        versions.push({ pin, version });
      }
      if (bytes > 2 * input.config.uploads.maxBytes)
        throw new RequestError(
          413,
          "The pinned Skill files this job reads exceed the claim byte limit",
        );
      const prepared = await preparePrefixDraft(tx, job, "save");
      if (prepared.prefix_reuse && !job.prefix_reuse)
        await auditJob(
          tx,
          deps,
          actor,
          prepared,
          "writing-reused",
          job.revision,
          prefixReuseReason(prepared.prefix_reuse),
        );
      const claimed = await claimDraftingJob(tx, deps, actor, prepared);
      const files = [];
      for (const { pin, version } of versions) {
        for (const file of version.inventory) {
          const content = await input.blobs.get(file.hash);
          if (createHash("sha256").update(content).digest("hex") !== file.hash)
            throw new Error("Pinned Skill integrity check failed");
          files.push({
            skillId: pin.skillId,
            versionHash: pin.hash,
            path: file.path,
            hash: file.hash,
            contentBase64: content.toString("base64"),
          });
        }
      }
      return {
        status: 200,
        value: {
          job: {
            ...publicDraftingJob(claimed),
            lease: {
              ...publicDraftingJob(claimed).lease,
              id: claimed.lease_id!,
            },
          },
          contextBundle: job.context_bundle,
          skills: skills.map((pin) => ({
            skillId: pin.skillId,
            versionHash: pin.hash,
          })),
          files,
          assessment: await assessDraft(tx, claimed, actor, input.blobs),
          instructions: (await draftingJobPrompt(tx, claimed, "claimed"))
            .prompt,
        },
      };
    }
    if (["submit", "finish", "renew", "release"].includes(action)) {
      fields(body, [
        "leaseId",
        "contextHash",
        "revision",
        ...(action === "finish" ? ["assessmentHash"] : []),
        ...(action === "renew" ? ["active"] : []),
        ...(action === "release" ? ["reason"] : []),
        ...(action === "submit" ? ["result", "keepClaim"] : []),
      ]);
      if (job.status !== "claimed")
        return conflict("This lease expired or the job is no longer claimed");
      requireLease(actor, job, body.leaseId, body.contextHash);
      if (
        browserReviewAction &&
        job.lease_kind !== "dashboard" &&
        !capabilities.compose
      )
        return conflict("This browser does not own the editing session");
      if (action === "submit" && job.lease_kind !== "agent")
        return conflict("Save dashboard edits through the review endpoint");
      if (
        body.revision !== undefined &&
        revisionInput(body.revision) !== job.revision &&
        !(
          action === "submit" &&
          revisionInput(body.revision) < job.revision &&
          body.result !== undefined &&
          canonicalHash(body.result) === (job.review_hash ?? job.result_hash)
        )
      )
        return conflict(
          "The suggestions changed; read the current job before saving",
        );
      if (body.keepClaim !== undefined && typeof body.keepClaim !== "boolean")
        throw new RequestError(400, "keepClaim must be a boolean");
      if (body.active !== undefined && typeof body.active !== "boolean")
        throw new RequestError(400, "active must be a boolean");
      const releaseReasons: Record<string, string> = {
        disconnect:
          "The MCP connection disconnected; saved suggestions were preserved",
        idle: "The editor was idle for 30 minutes; saved suggestions were preserved",
        "editor-closed":
          "The browser editor closed; saved suggestions were preserved",
        requested:
          "The editor requested release; saved suggestions were preserved",
      };
      if (
        body.reason !== undefined &&
        (typeof body.reason !== "string" ||
          !Object.hasOwn(releaseReasons, body.reason))
      )
        throw new RequestError(400, "Choose a supported release reason");
      if (action === "finish" && isAuthoringJob(job) && job.result !== null)
        validateLaneResult(job, job.review_result ?? job.result);
      if (
        action === "finish" &&
        job.lease_kind === "agent" &&
        job.result !== null
      ) {
        const assessment = await assessDraft(tx, job, actor, input.blobs);
        if (
          ((job.context_bundle.authoring?.packageReview ||
            body.assessmentHash !== undefined) &&
            body.assessmentHash !== assessment.assessmentHash) ||
          assessment.state !== "ready-for-handoff"
        )
          return {
            status: 409,
            value: {
              error: {
                code: "conflict",
                message:
                  "Handoff needs a current ready assessment. Read job_assessment and continue the conversation.",
              },
              assessment,
            },
          };
      }
      const mappedReview =
        (job.kind === "review-vote" ||
          !!job.context_bundle.authoring?.packageReview) &&
        job.context_bundle.authoring?.mapped;
      if (mappedReview && action === "finish")
        await tx.exec("savepoint review_assembly");
      const updated =
        action === "submit"
          ? await submitDraftingJob(
              tx,
              deps,
              actor,
              job,
              body.result,
              input.blobs,
              body.keepClaim === true,
            )
          : action === "finish"
            ? await finishDraftingJob(tx, deps, actor, job)
            : action === "renew"
              ? await renewDraftingJob(tx, deps, job, body.active === true)
              : await releaseDraftingJob(
                  tx,
                  deps,
                  actor,
                  job,
                  typeof body.reason === "string"
                    ? releaseReasons[body.reason]
                    : undefined,
                );
      if (isAuthoringJob(updated) && updated.status === "submitted") {
        if (
          action === "finish" ||
          (action === "submit" &&
            body.keepClaim !== true &&
            !job.context_bundle.authoring?.packageReview)
        ) {
          if (mappedReview && action === "submit")
            await tx.exec("savepoint review_assembly");
          try {
            updated.staged = await stageMappedDraft(
              tx,
              input.config,
              deps,
              actor,
              updated,
            );
          } catch (error) {
            if (
              !mappedReview ||
              !(error instanceof AuthoringAssemblyReviewError)
            )
              throw error;
            await tx.exec("rollback to savepoint review_assembly");
            const saved = action === "finish" ? job : updated;
            const findings = error.findings.map((message) =>
              publicKernelMessage(input.config, message),
            );
            await tx.query(
              `insert into drafting_assembly_failures(job_id,result_hash,package_state_hash,findings)
               select $1,$2,state_hash,$4::jsonb from workflow_packages where id=$3
               on conflict(job_id) do update set result_hash=excluded.result_hash,
               package_state_hash=excluded.package_state_hash,findings=excluded.findings`,
              [
                saved.id,
                saved.review_hash ?? saved.result_hash,
                saved.package_id,
                JSON.stringify(findings),
              ],
            );
            return {
              status: 409,
              value: {
                error: {
                  code: "conflict",
                  message:
                    "Package assembly found issues in the reviewed files. Use the findings to revise the affected package guidance.",
                },
                findings,
                assessment: await assessDraft(tx, saved, actor, input.blobs),
              },
            };
          }
        }
        Object.assign(job, updated);
        await syncRepairs();
      }
      const publicJob = publicDraftingJob(updated);
      const assessment = ["submit", "finish"].includes(action)
        ? await assessDraft(tx, updated, actor, input.blobs)
        : undefined;
      if (action === "submit") {
        const resultPath = `job.${publicJob.currentResultPath}`;
        const legacySubmission = body.keepClaim !== true;
        return {
          status: 200,
          value: {
            assessment,
            savedDraft: {
              resultHash: publicJob.currentResultHash,
              resultPath,
              revision: updated.revision,
              claimRetained: updated.status === "claimed",
              legacySubmission,
            },
            message: [
              `The latest draft was saved at ${resultPath}, with hash ${publicJob.currentResultHash}.`,
              "job.result and job.resultHash preserve the first submission. Use job.currentResultHash and job.currentResultPath to verify later drafts.",
              legacySubmission
                ? "This request omitted keepClaim: true and released the claim. Update and restart the local Badger MCP to retain claims across submissions and use finish_job. Releasing a saved draft keeps its suggestions available for review."
                : "Read the assessment and discuss the findings in this chat. Keep the claim until the Engineer explicitly asks to hand off.",
            ].join(" "),
            job: publicJob,
          },
        };
      }
      return { status: 200, value: { job: publicJob, assessment } };
    }
    if (context.credential.kind === "token")
      throw new RequestError(
        403,
        "Only a signed-in person accepts or discards suggestions",
      );
    const accept = action.startsWith("accept");
    if (
      accept &&
      job.context_bundle.authoring?.companion &&
      "nodeGuidance" in (job.review_result ?? job.result ?? {})
    )
      throw new RequestError(
        409,
        "Open writer findings in Build and release → Package → Findings, or use Copy Agent prompt on the submitted writer job to revise its saved draft.",
      );
    const planRepair = job.context_bundle.planRepair;
    const resultFields = draftResultFields(job.kind, !!planRepair);
    if (accept && planRepair) {
      if (job.reconciliationHeadId || job.status === "cancelled")
        return conflict("Request an agent repair against the current Plan.");
      if (job.waveReportsOpen)
        return conflict(
          "A source report is being edited. Review the repair after the Agent finishes.",
        );
      if (
        canonicalHash({ plan: body.plan, resolutions: body.resolutions }) !==
        (job.review_hash ?? job.result_hash)
      )
        return conflict(
          "Review the exact agent proposal or send it back for revision.",
        );
    }
    fields(body, [
      "revision",
      ...(accept ? resultFields : ["reason"]),
      ...(accept && job.kind === "draft-plan" ? ["reconciliation"] : []),
      "confirmationHash",
      "confirmed",
      "requestId",
    ]);
    if (previous)
      return conflict(
        "This request ID already confirmed a different drafting decision",
      );
    if (job.status !== "submitted" && !historicalPlan)
      return conflict("Only submitted suggestions can be reviewed");
    if (revisionInput(body.revision) !== job.revision)
      return conflict("The job changed; review it again");
    if (
      accept &&
      job.kind !== "draft-plan" &&
      job.review_hash !== null &&
      canonicalHash(
        Object.fromEntries(
          resultFields
            .filter((key) => body[key] !== undefined)
            .map((key) => [key, body[key]]),
        ),
      ) !== job.review_hash
    )
      return conflict(
        "The saved review changed. Open Review decisions again to use the saved edits.",
      );
    const reconcile =
      accept &&
      job.kind === "draft-plan" &&
      (job.reconciliationHeadId || body.reconciliation !== undefined);
    if (reconcile && !body.reconciliation)
      return conflict(
        "A new plan version was saved. Review this lane draft against the current plan.",
      );
    const reconciliation = reconcile
      ? (
          await reviewPlanReconciliation(tx, job, body.reconciliation, {
            plan: body.plan,
          })
        ).reconciliation
      : undefined;
    const preview = await jobDecisionPreview(
      tx,
      actor,
      job,
      accept ? "accept" : "reject",
      input.blobs,
      Object.fromEntries(resultFields.map((key) => [key, body[key]])),
      accept ? undefined : textInput(body.reason, "reason"),
      reconciliation,
    );
    if (action.endsWith("-preview")) {
      await auditJob(tx, deps, actor, job, "previewed", null);
      return { status: 200, value: { preview } };
    }
    if (body.confirmed !== true)
      throw new RequestError(400, "Confirm the reviewed suggestions");
    if (body.confirmationHash !== preview.confirmationHash)
      return conflict("The reviewed suggestions changed; preview them again");
    const decided = await decideDraftingJob(
      tx,
      deps,
      actor,
      job,
      preview,
      requestId!,
      inputHash!,
      input.blobs,
      input.config,
    );
    if (isAuthoringJob(decided)) {
      Object.assign(job, decided);
      await syncRepairs();
    } else if (decided.context_bundle.planRepair) {
      const refreshed = await reconcileDraftingJobs(
        tx,
        deps,
        actor,
        workflowId,
        versionId,
      );
      await syncWavePlanRepairs(
        tx,
        deps,
        actor,
        versionId,
        refreshed.current,
        refreshed.jobs,
      );
    }
    return { status: 200, value: { job: publicDraftingJob(decided) } };
  });
  reply.json(result.status, portableAuthoringHistory(result.value).snapshot);
}
