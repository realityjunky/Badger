import { authoringTarget } from "../authoring-session.js";
import { records } from "../records.js";
import {
  isAuthoringJob,
  validateLaneResult,
  acceptLaneResult,
} from "../authoring.js";
import { jobContract, leaseDeadline, liveLease } from "../jobs.js";
import type { ServiceConfig } from "../config.js";
import { portableAuthoringHistory } from "../authoring-history.js";
import type { AuthoringLaneId } from "@realityjunky/badger";
import {
  canonicalHash,
  composeFactoryPlan,
  factoryPlanDraftSchema,
  planRepairSchema,
  planRepairItems,
  type PlanRepair,
} from "@realityjunky/badger";
import { storePlan } from "../plans.js";
import { type WriteContext } from "../audit.js";
import type { Queryable } from "../database/database.js";
import type { ServiceDependencies } from "../dependencies.js";
import { RequestError } from "../http/errors.js";
import {
  readQuestions,
  readRound,
  saveQuestion,
} from "../questionnaire/store.js";
import { toIsoString } from "../util.js";
import {
  draftingContext,
  draftingInputHash,
  type DraftingBundle,
  type DraftingTarget,
} from "./context.js";
import {
  DRAFT_SCHEMAS,
  validateDraftResult,
  type DraftingKind,
  type DraftResult,
  type ImportedQuestion,
} from "./schema.js";
import {
  saveStudyRecordInTransaction,
  studyReferences,
} from "../source-study.js";
import type { BlobStore } from "../skills/blobs.js";
import { effectHead, validateEffectDraft } from "../script-effects.js";
import { readVersion } from "../skills/library.js";
import {
  resolutionPreview,
  resolveQuestion,
} from "../questionnaire/resolutions.js";
import { saveTranslation } from "../questionnaire/translations.js";
import {
  refuseImportedAgain,
  saveImportedQuestion,
} from "../questionnaire/imports.js";
import { readPromptTemplate } from "../prompt-templates.js";
import { saveDraftingReview, validateDraftingSubmission } from "./reviews.js";
import { workingDossierBasis } from "../working-dossier.js";
import type { PlanReconciliation } from "./plan-reconciliation.js";
import {
  acceptFindingResult,
  validateFindingResult,
  findingAssignmentCurrent,
  readFindings,
} from "../findings.js";

export type DraftingActor = WriteContext & { agentHost: string | null };
export interface DraftingJobRow {
  prefix_reuse?: import("@realityjunky/badger").PrefixReuse | null;
  staged?: boolean;
  superseded_by_findings: boolean;
  id: string;
  package_id: string | null;
  lane_id: AuthoringLaneId | null;
  workflow_version_id: string;
  kind: DraftingKind;
  round_id: string | null;
  skill_id: string | null;
  question_id: string | null;
  locale: string | null;
  parent_question_id: string | null;
  requester_id: string;
  context_bundle: DraftingBundle;
  context_hash: string;
  reconciliationHeadId?: string;
  waveReportsOpen?: boolean;
  repair_feedback: {
    responded?: boolean;
    revision: number;
    reason: string;
    resultHash: string;
  } | null;
  input_hash: string;
  request_id: string | null;
  schema_revision: number;
  attempt: number;
  heartbeat_at: Date | string | null;
  output_schema: object;
  status:
    "queued" | "claimed" | "submitted" | "accepted" | "rejected" | "cancelled";
  revision: number;
  lease_id: string | null;
  lease_person_id: string | null;
  lease_token_id: string | null;
  lease_agent_host: string | null;
  lease_until: string | Date | null;
  lease_kind: "agent" | "dashboard" | null;
  lease_activity_at: string | Date | null;
  result: DraftResult | null;
  result_hash: string | null;
  review_result: DraftResult | null;
  review_hash: string | null;
  review_person_id: string | null;
  review_updated_at: string | Date | null;
  review_revision: number;
  decision: unknown;
  created_at: string | Date;
}
function hasReviewableResult(job: DraftingJobRow) {
  return (
    job.result !== null &&
    (!job.repair_feedback || job.repair_feedback.responded === true)
  );
}

export function publicDraftingJob(row: DraftingJobRow) {
  const followUp = row.context_bundle.authoringFollowUp;
  const repair = row.context_bundle.planRepair;
  return {
    id: row.id,
    contract: jobContract(
      "drafting",
      { ...row, result_hash: row.review_hash ?? row.result_hash },
      row.kind,
      row.status === "claimed"
        ? "running"
        : row.status === "accepted"
          ? "succeeded"
          : row.status === "rejected"
            ? "failed"
            : row.status,
      row.attempt,
      row.request_id
        ? [row.workflow_version_id, row.requester_id, row.request_id]
        : row.id,
      row.lease_person_id,
      row.lease_id,
    ),
    workflowVersionId: row.workflow_version_id,
    kind: row.kind,
    ...(row.context_bundle.findingWork && {
      findingWork: {
        findingIds: row.context_bundle.findingWork.findingIds,
        subjectHash: row.context_bundle.findingWork.subjectHash,
      },
      feedback: row.repair_feedback,
    }),
    packageId: row.package_id,
    laneId: row.lane_id,
    ...(isAuthoringJob(row) && { authoringTarget: authoringTarget(row) }),
    ...(row.prefix_reuse && { prefixReuse: row.prefix_reuse }),
    ...(row.context_bundle.authoring?.packageReview && {
      combinedPackage: true,
    }),
    ...(row.staged && { staged: true }),
    roundId: row.round_id,
    skillId: row.skill_id,
    skillHash:
      row.context_bundle.pins?.find((pin) => pin.skillId === row.skill_id)
        ?.hash ?? null,
    questionId: row.question_id,
    locale: row.locale,
    outputLocale: row.locale ?? row.context_bundle.version?.locale ?? null,
    parentQuestionId: row.parent_question_id,
    requesterId: row.requester_id,
    contextHash: row.context_hash,
    ...(row.reconciliationHeadId && {
      reconciliationHeadId: row.reconciliationHeadId,
    }),
    ...(repair && {
      planRepair: {
        packageId: repair.packageId,
        wave: repair.wave,
        basePlanVersionId: repair.basePlan.id,
        reportIds: repair.reports.map((report) => report.jobId),
        sourceDraftIds: repair.recovery?.draftIds ?? [],
        items: planRepairItems(repair),
      },
      feedback: row.repair_feedback,
    }),
    currentResultHash: row.review_hash ?? row.result_hash,
    currentResultPath:
      row.review_result !== null
        ? "review.result"
        : row.result !== null
          ? "result"
          : null,
    promptTemplate: row.context_bundle.promptTemplate
      ? {
          id: row.context_bundle.promptTemplate.id,
          revision: row.context_bundle.promptTemplate.revision,
          hash: row.context_bundle.promptTemplate.hash,
        }
      : null,
    outputSchema: row.output_schema,
    revision: row.revision,
    status: row.status,
    lease:
      row.lease_id === null
        ? null
        : {
            kind: row.lease_kind!,
            claimHash: canonicalHash(row.lease_id),
            personId: row.lease_person_id,
            agentHost: row.lease_agent_host,
            until: toIsoString(row.lease_until!),
          },
    result: row.result,
    resultHash: row.result_hash,
    review:
      row.review_result === null
        ? null
        : {
            result: row.review_result,
            resultHash: row.review_hash,
            personId: row.review_person_id,
            revision: row.review_revision,
            updatedAt: toIsoString(row.review_updated_at!),
          },
    decision: row.decision,
    ...(followUp && {
      authoringFollowUp: {
        jobId: followUp.jobId,
        lane: followUp.lane,
        resultHash: followUp.resultHash,
        action: followUp.action,
        findings: followUp.findings,
        basePlanVersionId: followUp.basePlan.id,
      },
    }),
    createdAt: toIsoString(row.created_at),
  };
}

export function isQuestionnaireDraftingJob(job: DraftingJobRow) {
  return (
    !job.context_bundle.findingWork &&
    job.kind !== "draft-plan" &&
    !isAuthoringJob(job)
  );
}

export function draftingTarget(job: DraftingJobRow): DraftingTarget {
  return {
    kind: job.kind,
    roundId: job.round_id,
    parentQuestionId: job.parent_question_id,
    skillId: job.skill_id,
    questionId: job.question_id,
    locale: job.locale,
  };
}

export async function auditJob(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  action: string,
  before: number | null,
  reason: string | null = null,
) {
  await records(tx, deps).audit({
    actor: { personId: actor.personId, credential: actor.credential },
    channel: actor.channel,
    agentHost: actor.agentHost,
    action: `drafting-job.${action}`,
    target: { type: "drafting-job", id: job.id },
    before: before === null ? null : { revision: before, hash: job.input_hash },
    after: {
      revision: job.revision,
      hash: job.review_hash ?? job.result_hash ?? job.input_hash,
    },
    reason,
    requestId: actor.requestId,
  });
}

export async function readDraftingJobs(
  tx: Queryable,
  versionId: string,
  mappedLaneJobId?: string,
) {
  const scope = mappedLaneJobId
    ? `and (j.id=$2 or j.status in ('queued','claimed','submitted') or not exists (
         select 1 from drafting_jobs target join workflow_packages package on package.id=target.package_id
          where target.id=$2 and target.workflow_version_id=$1 and target.deleted_at is null
            and target.kind in ('authoring-lane','review-vote') and package.invalidated_at is null
            and jsonb_typeof(package.authoring_plan #> '{semanticDossier,workingDossier,content,contract}')='object'))`
    : "";
  return (
    await tx.query<DraftingJobRow>(
      `select j.*,exists(select 1 from mapped_package_outputs o where o.job_id=j.id and o.result_hash=coalesce(j.review_hash,j.result_hash)) as staged
         from drafting_jobs j where j.workflow_version_id=$1 and j.deleted_at is null ${scope} order by j.created_at,j.id`,
      mappedLaneJobId ? [versionId, mappedLaneJobId] : [versionId],
    )
  ).rows;
}

export async function finishInbox(
  tx: Queryable,
  deps: ServiceDependencies,
  id: string,
) {
  await tx.query(
    "update inbox_items set state = 'done', revision = revision + 1, updated_at = $2 where drafting_job_id = $1 and state <> 'done'",
    [id, deps.clock.now()],
  );
}

export async function deletePlanDraft(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
) {
  const deleted = (
    await tx.query<DraftingJobRow>(
      `update drafting_jobs
       set status = 'cancelled', revision = revision + 1, deleted_at = $2, updated_at = $2
       where id = $1 returning *`,
      [job.id, deps.clock.now()],
    )
  ).rows[0]!;
  await finishInbox(tx, deps, job.id);
  await auditJob(tx, deps, actor, deleted, "deleted", job.revision);
}

async function openDraftingInbox(
  tx: Queryable,
  deps: ServiceDependencies,
  job: DraftingJobRow,
) {
  await records(tx, deps).notify(job.workflow_version_id, job.id, {
    kind: "job-submitted",
    personId: job.requester_id,
    gate:
      isAuthoringJob(job) ||
      (job.context_bundle.findingWork && job.kind !== "draft-plan")
        ? "package"
        : job.kind === "draft-plan"
          ? "plan"
          : "questionnaire",
  });
}

/**
 * Called under the workflow/version locks before reading or changing jobs.
 * A job is cancelled only when the inputs its kind reads change.
 */
export async function reconcileDraftingJobs(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  workflowId: string,
  versionId: string,
  mappedLaneJobId?: string,
) {
  const current = await draftingContext(
    tx,
    workflowId,
    versionId,
    actor.personId,
  );
  const jobs = await readDraftingJobs(tx, versionId, mappedLaneJobId);
  const findingView = jobs.some(
    (job) =>
      job.context_bundle.findingWork &&
      ["queued", "claimed", "submitted"].includes(job.status),
  )
    ? await readFindings(tx, versionId)
    : null;
  for (const job of jobs) {
    const followUp =
      job.kind === "draft-plan" &&
      (job.context_bundle.authoringFollowUp ?? job.context_bundle.planRepair);
    const historical =
      job.status === "cancelled" &&
      followUp &&
      (job.result !== null || !!job.context_bundle.planRepair);
    if (!historical && !["queued", "claimed", "submitted"].includes(job.status))
      continue;
    let inputs = current.bundle;
    if (job.kind === "source-study" && job.result !== null) {
      const pin = job.context_bundle.pins.find(
        (entry) => entry.skillId === job.skill_id,
      );
      const review = pin ? await effectHead(tx, pin.skillId, pin.hash) : null;
      if (pin && review?.content.sourceJobId === job.id)
        inputs = {
          ...inputs,
          pins: inputs.pins.map((entry) =>
            entry.skillId === pin.skillId && entry.hash === pin.hash
              ? { ...entry, effectRevision: pin.effectRevision }
              : entry,
          ),
        };
    }
    const target = draftingTarget(job);
    const planning = inputs.planning;
    const legacy = portableAuthoringHistory(job.context_bundle).legacy;
    if (
      followUp &&
      planning?.basePlanVersionId &&
      ((historical && !!job.context_bundle.authoringFollowUp) ||
        planning.basePlanVersionId !== followUp.basePlan.id) &&
      job.context_bundle.planning?.basePlanVersionId === followUp.basePlan.id &&
      current.planDossierHash === planning.input.dossierHash &&
      !legacy
    ) {
      const originalBase = {
        ...inputs,
        planning: { ...planning, basePlanVersionId: followUp.basePlan.id },
      };
      if (draftingInputHash(originalBase, target) === job.input_hash) {
        job.reconciliationHeadId = planning.basePlanVersionId;
      }
    }
    if (historical) continue;
    // Reproject saved discovery inputs so jobs queued before optional reviews
    // compare the same workflow evidence as new jobs.
    const inputHash =
      (job.kind === "draft-questions" || job.kind === "draft-follow-ups") &&
      job.context_bundle.sourceStudy
        ? draftingInputHash(job.context_bundle, target)
        : job.input_hash;
    const changed =
      legacy ||
      Boolean(
        job.context_bundle.findingWork &&
        job.kind === "draft-plan" &&
        (job.context_bundle.planning?.basePlanVersionId !==
          inputs.planning?.basePlanVersionId ||
          inputHash !== draftingInputHash(inputs, target)),
      ) ||
      Boolean(
        job.context_bundle.findingWork &&
        findingView &&
        !findingAssignmentCurrent(job, findingView),
      ) ||
      ((!job.reconciliationHeadId || !!job.context_bundle.planRepair) &&
        !isAuthoringJob(job) &&
        !job.context_bundle.findingWork &&
        inputHash !== draftingInputHash(inputs, target));
    const expired =
      job.status === "claimed" && !liveLease(job.lease_until, deps.clock.now());
    if (!changed && !expired) continue;
    const before = job.revision;
    const updated = (
      await tx.query<DraftingJobRow>(
        `update drafting_jobs set status = $2, revision = revision + 1, lease_id = null, lease_person_id = null,
       lease_token_id = null, lease_agent_host = null, lease_until = null,
       lease_kind = null, lease_activity_at = null, updated_at = $3 where id = $1 returning *`,
        [
          job.id,
          changed
            ? "cancelled"
            : hasReviewableResult(job)
              ? "submitted"
              : "queued",
          deps.clock.now(),
        ],
      )
    ).rows[0]!;
    Object.assign(job, updated);
    if (changed) await finishInbox(tx, deps, job.id);
    else if (job.status === "submitted") await openDraftingInbox(tx, deps, job);
    await auditJob(
      tx,
      deps,
      actor,
      job,
      changed ? "cancelled" : "lease-expired",
      before,
      changed ? "The job's inputs changed" : "The claim lease expired",
    );
  }
  return { jobs, current };
}

export async function createDraftingJob(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  versionId: string,
  input: DraftingTarget,
  current: Awaited<ReturnType<typeof draftingContext>>,
  planRepair?: PlanRepair,
  findingWork?: import("../findings.js").FindingWorkContext,
  requestId?: string,
) {
  if (requestId) {
    const previous = (
      await tx.query<DraftingJobRow & { deleted_at: Date | null }>(
        "select * from drafting_jobs where workflow_version_id=$1 and requester_id=$2 and request_id=$3",
        [versionId, actor.personId, requestId],
      )
    ).rows[0];
    if (previous) {
      if (
        previous.deleted_at !== null ||
        canonicalHash(draftingTarget(previous)) !== canonicalHash(input)
      )
        throw new RequestError(
          409,
          "The drafting request ID is already bound to another request",
        );
      return previous;
    }
  }
  if (
    input.kind === "draft-plan" &&
    current.bundle.planning?.input.dossier.workingDossier?.content.contract
  )
    throw new RequestError(
      409,
      "Revise the workflow map to change compiled behavior.",
    );
  if (input.kind === "draft-plan" && !current.bundle.planning)
    throw new RequestError(
      409,
      "Approve the current dossier before requesting a plan draft",
    );
  const round = input.roundId
    ? await readRound(tx, versionId, input.roundId)
    : null;
  if (round && round.state !== "draft")
    throw new RequestError(
      409,
      "Choose a draft round for the suggested questions",
    );
  if (input.parentQuestionId) {
    const parent = (
      await readQuestions(tx, versionId, actor.personId, true)
    ).find((q) => q.id === input.parentQuestionId);
    if (!parent || parent.state === "draft")
      throw new RequestError(
        400,
        "Choose a published parent question in this workflow version",
      );
  }
  if (
    input.skillId &&
    !current.bundle.pins.some((p) => p.skillId === input.skillId)
  )
    throw new RequestError(
      400,
      "Choose a Skill pinned by this workflow version",
    );
  if (
    input.questionId &&
    !current.bundle.questions.some(
      (q) =>
        q.id === input.questionId &&
        (input.kind !== "restate-answer" ||
          ["answered", "needs-reconfirmation"].includes(q.state)),
    )
  )
    throw new RequestError(
      400,
      "Choose a question in this workflow version; restatements need submitted answers",
    );
  const bundle = {
    ...current.bundle,
    ...(findingWork && { findingWork }),
    ...(planRepair && { planRepair }),
    promptTemplate: await readPromptTemplate(tx, input.kind),
  };
  const job = (
    await tx.query<DraftingJobRow>(
      `insert into drafting_jobs (id, workflow_version_id, kind, round_id, parent_question_id, requester_id, context_bundle, context_hash, output_schema, created_at, updated_at, skill_id, question_id, locale, input_hash,request_id)
     values ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$10,$11,$12,$13,$14,$15) returning *`,
      [
        deps.ids.next(),
        versionId,
        input.kind,
        input.roundId,
        input.parentQuestionId,
        actor.personId,
        JSON.stringify(bundle),
        canonicalHash(bundle),
        JSON.stringify(
          planRepair
            ? planRepairSchema(current.bundle.planning!.input, planRepair)
            : input.kind === "draft-plan"
              ? factoryPlanDraftSchema(current.bundle.planning!.input)
              : DRAFT_SCHEMAS[input.kind],
        ),
        deps.clock.now(),
        input.skillId,
        input.questionId,
        input.locale,
        draftingInputHash(bundle, input),
        requestId ?? null,
      ],
    )
  ).rows[0]!;
  await auditJob(tx, deps, actor, job, "queued", null);
  return job;
}

export async function claimDraftingJob(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  kind: "agent" | "dashboard" = "agent",
) {
  const claimed = (
    await tx.query<DraftingJobRow>(
      `update drafting_jobs set status = 'claimed', revision = revision + 1, lease_id = $2, lease_person_id = $3,
     lease_token_id = $4, lease_agent_host = $5, lease_until = $6,
     lease_kind = $8, lease_activity_at = $7, heartbeat_at = $7, updated_at = $7, attempt = attempt + 1
     where id = $1 and revision = $9 and status in ('queued','submitted') and input_hash = $10 returning *`,
      [
        job.id,
        deps.ids.next(),
        actor.personId,
        actor.credential.kind === "token" ? actor.credential.id : null,
        actor.agentHost,
        leaseDeadline("drafting", deps.clock.now()),
        deps.clock.now(),
        kind,
        job.revision,
        job.input_hash,
      ],
    )
  ).rows[0]!;
  if (!claimed)
    throw new RequestError(409, "The drafting job changed before claim");
  await finishInbox(tx, deps, job.id);
  await auditJob(tx, deps, actor, claimed, "claimed", job.revision);
  return claimed;
}

export function requireLease(
  actor: DraftingActor,
  job: DraftingJobRow,
  leaseId: unknown,
  contextHash: unknown,
) {
  if (
    job.lease_id !== leaseId ||
    job.context_hash !== contextHash ||
    job.lease_person_id !== actor.personId ||
    job.lease_token_id !==
      (actor.credential.kind === "token" ? actor.credential.id : null) ||
    job.lease_agent_host !== actor.agentHost
  )
    throw new RequestError(
      409,
      "Quote your current claim's lease and context hash from the same token and Agent host",
    );
}

export async function submitDraftingJob(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  result: unknown,
  blobs: BlobStore,
  keepClaim = false,
) {
  let saved: DraftingJobRow;
  if (job.result === null) {
    const validated = await validateDraftingSubmission(tx, job, result, blobs);
    saved = (
      await tx.query<DraftingJobRow>(
        `update drafting_jobs set revision = revision + 1, result = $2, result_hash = $3,
         updated_at = $4 where id = $1 returning *`,
        [
          job.id,
          JSON.stringify(validated),
          canonicalHash(validated),
          deps.clock.now(),
        ],
      )
    ).rows[0]!;
    await auditJob(tx, deps, actor, saved, "draft-saved", job.revision);
  } else {
    saved = await saveDraftingReview(tx, deps, actor, job, result, blobs);
  }
  if (job.repair_feedback && !job.repair_feedback.responded) {
    saved = (
      await tx.query<DraftingJobRow>(
        "update drafting_jobs set repair_feedback=repair_feedback || '{\"responded\":true}'::jsonb where id=$1 returning *",
        [job.id],
      )
    ).rows[0]!;
  }
  return keepClaim
    ? renewDraftingJob(tx, deps, saved, true)
    : finishDraftingJob(
        tx,
        deps,
        actor,
        saved,
        "A legacy submission saved suggestions and released the claim",
      );
}

export async function renewDraftingJob(
  tx: Queryable,
  deps: ServiceDependencies,
  job: DraftingJobRow,
  active = false,
) {
  const now = deps.clock.now();
  const activity = active ? now : new Date(job.lease_activity_at!);
  const renewed = (
    await tx.query<DraftingJobRow>(
      `update drafting_jobs set lease_until = $2, updated_at = $3, heartbeat_at = $3, lease_activity_at = $4
     where id = $1 and status = 'claimed' and lease_id = $5 and revision = $6 and lease_until > $3 returning *`,
      [
        job.id,
        leaseDeadline("drafting", activity),
        now,
        activity,
        job.lease_id,
        job.revision,
      ],
    )
  ).rows[0];
  if (!renewed)
    throw new RequestError(409, "The drafting claim expired or changed");
  return renewed;
}

export async function finishDraftingJob(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  reason = "The editor finished the drafting session",
) {
  if (!hasReviewableResult(job))
    throw new RequestError(
      409,
      "Submit suggestions before finishing this session",
    );
  const submitted = (
    await tx.query<DraftingJobRow>(
      `update drafting_jobs set status = 'submitted', revision = revision + 1,
       lease_id = null, lease_person_id = null, lease_token_id = null, lease_agent_host = null,
       lease_until = null, lease_kind = null, lease_activity_at = null,
       updated_at = $2 where id = $1 and status='claimed' and lease_id=$3 and revision=$4 and lease_until>$2 returning *`,
      [job.id, deps.clock.now(), job.lease_id, job.revision],
    )
  ).rows[0];
  if (!submitted)
    throw new RequestError(409, "The drafting claim expired or changed");
  await openDraftingInbox(tx, deps, submitted);
  await auditJob(tx, deps, actor, submitted, "submitted", job.revision, reason);
  return submitted;
}

export async function releaseDraftingJob(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  reason = "The claim was released; saved suggestions were preserved",
) {
  if (hasReviewableResult(job))
    return finishDraftingJob(tx, deps, actor, job, reason);
  const released = (
    await tx.query<DraftingJobRow>(
      `update drafting_jobs set status = 'queued', revision = revision + 1, lease_id = null, lease_person_id = null,
     lease_token_id = null, lease_agent_host = null, lease_until = null,
     lease_kind = null, lease_activity_at = null, updated_at = $2 where id = $1 returning *`,
      [job.id, deps.clock.now()],
    )
  ).rows[0]!;
  await auditJob(tx, deps, actor, released, "released", job.revision, reason);
  return released;
}

export async function jobDecisionPreview(
  tx: Queryable,
  actor: DraftingActor,
  job: DraftingJobRow,
  action: "accept" | "reject",
  blobs: BlobStore,
  result?: unknown,
  reason?: unknown,
  reconciliation?: PlanReconciliation,
) {
  const decision =
    action === "accept"
      ? validateDraftResult(
          job.kind,
          job.output_schema,
          result,
          job.context_bundle.pins.find((pin) => pin.skillId === job.skill_id),
        )
      : { reason };
  if ("interfaces" in decision && decision.facts.length) {
    const basis = await workingDossierBasis(tx, job.workflow_version_id);
    if (!basis.legacy && (basis.available || basis.revision))
      throw new RequestError(
        409,
        "Apply source evidence in the workflow's working dossier",
      );
  }
  if ("interfaces" in decision && decision.scriptEffects !== undefined) {
    const pin = job.context_bundle.pins.find(
      (entry) => entry.skillId === job.skill_id,
    )!;
    decision.scriptEffects = await validateEffectDraft(
      tx,
      blobs,
      await readVersion(tx, pin.skillId, pin.hash),
      decision.scriptEffects,
    );
  }
  if (action === "accept" && isAuthoringJob(job))
    validateLaneResult(job, decision);
  if (action === "accept" && job.context_bundle.findingWork)
    validateFindingResult(job, decision as DraftResult);
  if (action === "accept" && job.kind === "import-open-questions")
    await refuseImportedAgain(
      tx,
      job.workflow_version_id,
      (decision as { questions: ImportedQuestion[] }).questions,
    );
  if ("plan" in decision) {
    const composition = composeFactoryPlan(
      job.context_bundle.planning!.input,
      decision.plan,
    );
    if (composition.findings.length)
      throw new RequestError(
        409,
        "Repair the kernel's plan findings before accepting",
        { findings: composition.findings },
      );
  }
  const resolution =
    action === "accept" && "facts" in decision && !("interfaces" in decision)
      ? await resolutionPreview(
          tx,
          job.workflow_version_id,
          job.question_id!,
          actor.personId,
          {
            revision: job.context_bundle.questions.find(
              (q) => q.id === job.question_id,
            )!.revision,
            kind: "confirmed",
            facts: decision.facts,
          },
        )
      : null;
  const bound = {
    jobId: job.id,
    revision: job.revision,
    contextHash: job.context_hash,
    resultHash: job.result_hash,
    action,
    decision,
    ...(reconciliation && { reconciliation }),
    resolutionConfirmationHash: resolution?.confirmationHash ?? null,
  };
  return { ...bound, confirmationHash: canonicalHash(bound) };
}

export async function decideDraftingJob(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: DraftingActor,
  job: DraftingJobRow,
  preview: Awaited<ReturnType<typeof jobDecisionPreview>>,
  requestId: string,
  inputHash: string,
  blobs: BlobStore,
  config: ServiceConfig,
) {
  const authoringDecision =
    preview.action === "accept" && isAuthoringJob(job)
      ? await acceptLaneResult(tx, config, deps, actor, job, preview.decision)
      : null;
  const questionIds: string[] = [];
  if (preview.action === "accept" && job.context_bundle.findingWork)
    await acceptFindingResult(
      tx,
      deps,
      actor,
      job,
      preview.decision as DraftResult,
      blobs,
      config,
    );
  let planVersionId: string | null = null;
  if (preview.action === "accept" && "plan" in preview.decision) {
    const planning = job.context_bundle.planning!;
    const stored = await storePlan(
      tx,
      deps,
      actor,
      composeFactoryPlan(planning.input, preview.decision.plan),
      preview.reconciliation?.headVersionId ?? planning.basePlanVersionId,
    );
    planVersionId = stored.version.id;
  }
  if (preview.action === "accept" && "questions" in preview.decision) {
    for (const content of preview.decision.questions) {
      const question =
        "question" in content
          ? await saveImportedQuestion(
              tx,
              deps,
              actor,
              blobs,
              job.workflow_version_id,
              job.round_id!,
              job.id,
              job.context_bundle.pins.find((p) => p.skillId === job.skill_id)!,
              content,
            )
          : await saveQuestion(
              tx,
              deps,
              actor,
              job.workflow_version_id,
              job.round_id!,
              content,
            );
      if (job.parent_question_id)
        await tx.query(
          "update questions set parent_question_id = $2 where id = $1",
          [question.id, job.parent_question_id],
        );
      questionIds.push(question.id);
    }
  }
  const studyRecordIds: string[] = [];
  if (preview.action === "accept" && "interfaces" in preview.decision) {
    for (const [kind, contents] of [
      ["fact", preview.decision.facts],
      ["interface", preview.decision.interfaces],
    ] as const) {
      for (const content of contents) {
        if (
          !studyReferences(content).some((ref) => ref.skillId === job.skill_id)
        )
          throw new RequestError(
            400,
            "Study results must reference the job's pinned Skill",
          );
        const record = await saveStudyRecordInTransaction(
          tx,
          deps,
          actor,
          blobs,
          job.workflow_version_id,
          kind,
          { content },
        );
        studyRecordIds.push(record.id);
      }
    }
  }
  let resolutionId: string | null = null;
  if (
    preview.action === "accept" &&
    "facts" in preview.decision &&
    !("interfaces" in preview.decision)
  ) {
    const result = await resolveQuestion(
      tx,
      deps,
      actor,
      job.workflow_version_id,
      job.question_id!,
      {
        revision: job.context_bundle.questions.find(
          (q) => q.id === job.question_id,
        )!.revision,
        kind: "confirmed",
        facts: preview.decision.facts,
      },
      preview.resolutionConfirmationHash!,
      `drafting-job:${job.id}`,
    );
    resolutionId = result.resolution.id;
  }
  const translationId =
    preview.action === "accept" && "text" in preview.decision
      ? await saveTranslation(tx, deps, actor, {
          questionId: job.question_id!,
          questionRevision: job.context_bundle.questions.find(
            (q) => q.id === job.question_id,
          )!.revision,
          locale: job.locale!,
          ...preview.decision,
          jobId: job.id,
        })
      : null;
  const decided = (
    await tx.query<DraftingJobRow>(
      "update drafting_jobs set status = $2, revision = revision + 1, decision = $3, updated_at = $4 where id = $1 returning *",
      [
        job.id,
        preview.action === "accept" ? "accepted" : "rejected",
        JSON.stringify({
          ...preview,
          ...(authoringDecision ?? {}),
          personId: actor.personId,
          questionIds,
          ...(planVersionId ? { planVersionId } : {}),
          studyRecordIds,
          resolutionId,
          translationId,
        }),
        deps.clock.now(),
      ],
    )
  ).rows[0]!;
  await finishInbox(tx, deps, job.id);
  await auditJob(
    tx,
    deps,
    actor,
    decided,
    decided.status,
    job.revision,
    "reason" in preview.decision ? String(preview.decision.reason) : null,
  );
  await tx.query(
    "insert into drafting_job_decisions (person_id, request_id, job_id, input_hash, response) values ($1,$2,$3,$4,$5)",
    [
      actor.personId,
      requestId,
      job.id,
      inputHash,
      JSON.stringify({ job: publicDraftingJob(decided) }),
    ],
  );
  return decided;
}
