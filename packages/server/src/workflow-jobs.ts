import type { AuditWriteContext } from "./audit.js";
import type { ServiceDependencies } from "./dependencies.js";
import {
  records,
  recordTransaction,
  type RecordTransaction,
} from "./records.js";
import type { Queryable } from "./database/database.js";
import type {
  SourceCheckWorkerOptions,
  JobStatus,
  JobOutcome,
  WorkflowJob,
} from "./workflow-source.js";
import {
  boundedFailure,
  jobActivity,
  jobContract,
  leaseDeadline,
  liveLease,
  retryAt,
} from "./jobs.js";
import { toIsoString } from "./util.js";

export interface JobRow {
  input_hash: string;
  result_hash: string | null;
  schema_revision: number;
  attempt: number;
  retry_at: Date | string | null;
  heartbeat_at: Date | string | null;
  superseded_until: Date | string | null;
  id: string;
  kind: WorkflowJob["kind"];
  workflow_version_id: string;
  requester_id: string;
  status: JobStatus;
  requested_at: Date | string;
  started_at: Date | string | null;
  finished_at: Date | string | null;
  lease_until: Date | string | null;
  worker_id: string | null;
  pins_hash: string;
  plan_version_hash: string | null;
  proposal_hash: string | null;
  proposal_confirmation_id: string | null;
  replace_state_hash: string | null;
  request_id: string | null;
  generation_confirmation_id: string | null;
  creator_state_hash: string | null;
  evaluation_package_id: string | null;
  evaluation_package_hash: string | null;
  progress: { phase: string } | null;
  outcome: JobOutcome | null;
  error: string | null;
  revision: number;
}

export const JOB_COLUMNS = `schema_revision,input_hash,result_hash,attempt,retry_at,heartbeat_at,superseded_until,id, kind, workflow_version_id, requester_id, status,
  requested_at, started_at, finished_at, lease_until, worker_id, pins_hash,
  outcome - 'sources' as outcome, error, revision, plan_version_hash,
  proposal_hash, proposal_confirmation_id, replace_state_hash, request_id, generation_confirmation_id, creator_state_hash, evaluation_package_id, evaluation_package_hash, progress`;

export function toJob(row: JobRow): WorkflowJob {
  return {
    contract: jobContract(
      "workflow",
      row,
      row.kind,
      row.status,
      row.attempt,
      row.request_id === null ? row.id : [row.requester_id, row.request_id],
      row.worker_id,
      [row.id, row.worker_id, row.revision],
    ),
    retryAt: row.retry_at === null ? null : toIsoString(row.retry_at),
    heartbeatAt:
      row.heartbeat_at === null ? null : toIsoString(row.heartbeat_at),
    id: row.id,
    kind: row.kind,
    workflowVersionId: row.workflow_version_id,
    requesterId: row.requester_id,
    status: row.status,
    requestedAt: toIsoString(row.requested_at),
    startedAt: row.started_at === null ? null : toIsoString(row.started_at),
    finishedAt: row.finished_at === null ? null : toIsoString(row.finished_at),
    leaseUntil: row.lease_until === null ? null : toIsoString(row.lease_until),
    workerId: row.worker_id,
    pinsHash: row.pins_hash,
    planVersionHash: row.plan_version_hash,
    proposalHash: row.proposal_hash,
    proposalConfirmationId: row.proposal_confirmation_id,
    replaceStateHash: row.replace_state_hash,
    requestId: row.request_id,
    generationConfirmationId: row.generation_confirmation_id,
    creatorStateHash: row.creator_state_hash,
    evaluationPackageId: row.evaluation_package_id,
    evaluationPackageHash: row.evaluation_package_hash,
    progress: row.progress,
    outcome: row.outcome,
    error: row.error,
    revision: row.revision,
  };
}

export async function listWorkflowJobs(
  database: Queryable,
  workflowVersionId: string,
): Promise<WorkflowJob[]> {
  const result = await database.query<JobRow>(
    `select ${JOB_COLUMNS} from workflow_jobs
      where workflow_version_id = $1 order by requested_at desc, id desc`,
    [workflowVersionId],
  );
  return result.rows.map(toJob);
}

type Options = SourceCheckWorkerOptions;
type FinalStatus = Exclude<JobStatus, "queued" | "running">;

async function readRow(tx: Queryable, id: string) {
  const row = (
    await tx.query<JobRow>(
      `select ${JOB_COLUMNS} from workflow_jobs where id = $1`,
      [id],
    )
  ).rows[0];
  if (!row) throw new Error("Missing workflow job");
  return row;
}

function owns(row: JobRow, job: WorkflowJob, options: Options) {
  return (
    row.status === "running" &&
    row.worker_id === options.workerId &&
    row.revision === job.revision &&
    row.input_hash === job.contract.inputHash &&
    liveLease(row.lease_until, options.dependencies.clock.now())
  );
}

export async function loadClaim(options: Options, job: WorkflowJob) {
  const row = await readRow(options.database, job.id);
  return { current: toJob(row), active: owns(row, job, options) };
}

async function setSourceStatus(
  tx: Queryable,
  id: string,
  status: "running" | "queued" | "failed",
  now: Date,
) {
  await tx.query(
    `update workflow_source_checks set status=$2, revision=revision+1,
     started_at=case when $2='running' then $3 else started_at end,
     finished_at=case when $2='failed' then $3 else null end where job_id=$1`,
    [id, status, now],
  );
}

import { observe } from "@realityjunky/badger/telemetry";
export async function claimWorkflowJob(options: Options) {
  const { database, dependencies: deps, workerId } = options;
  const result = await database.transaction(async (tx) => {
    const now = deps.clock.now();
    const candidate = (
      await tx.query<{ id: string }>(
        `select job.id from workflow_jobs job join workflow_versions version on version.id=job.workflow_version_id
       where ((job.status='queued' and (job.retry_at is null or job.retry_at <= $1))
          or (job.status='running' and job.lease_until <= $1))
       and not exists (select 1 from workflow_jobs active
           where active.workflow_version_id=job.workflow_version_id
             and active.status='running' and active.id<>job.id)
       order by job.requested_at,job.id limit 1 for no key update of version,job skip locked`,
        [now],
      )
    ).rows[0];
    if (!candidate) return null;
    const current = toJob(await readRow(tx, candidate.id));
    if (
      current.status === "running" &&
      !retryAt("workflow", current.contract.attempt, now)
    ) {
      const exhausted = (
        await tx.query<JobRow>(
          `update workflow_jobs set status='failed',error='Worker lease expired on the final attempt',
          lease_until=null,finished_at=$2,revision=revision+1 where id=$1 returning ${JOB_COLUMNS}`,
          [candidate.id, now],
        )
      ).rows[0]!;
      await setSourceStatus(tx, candidate.id, "failed", now);
      await jobActivity(
        tx,
        deps,
        toJob(exhausted).contract,
        workerId,
        exhausted.error,
      );
      return toJob(exhausted);
    }
    const claimed = toJob(
      (
        await tx.query<JobRow>(
          `update workflow_jobs set status='running', started_at=coalesce(started_at,$2),
       lease_until=$3,worker_id=$4,revision=revision+1,attempt=attempt+1,heartbeat_at=$2,
       error=null,retry_at=null where id=$1 returning ${JOB_COLUMNS}`,
          [
            candidate.id,
            now,
            leaseDeadline("workflow", now, options.leaseMilliseconds),
            workerId,
          ],
        )
      ).rows[0]!,
    );
    await setSourceStatus(tx, claimed.id, "running", now);
    await jobActivity(
      tx,
      deps,
      claimed.contract,
      workerId,
      current.status === "running" ? "Recovered expired lease" : null,
    );
    return claimed;
  });
  if (result)
    observe({
      area: "worker",
      operation: result.kind,
      job: result.id,
      attempt: result.contract.attempt,
      ageMs: deps.clock.now().getTime() - Date.parse(result.requestedAt),
      outcome:
        result.status === "failed"
          ? "expired"
          : result.contract.attempt > 1
            ? "retry"
            : "attempt",
    });
  return result;
}

export async function renewWorkflowJob(
  options: Options,
  job: WorkflowJob,
  phase?: string,
) {
  const now = options.dependencies.clock.now();
  await options.database.query(
    `update workflow_jobs set heartbeat_at=$4,lease_until=$5,progress=coalesce($6::jsonb,progress)
      where id=$1 and worker_id=$2 and revision=$3 and status='running' and lease_until>$4 and input_hash=$7`,
    [
      job.id,
      options.workerId,
      job.revision,
      now,
      leaseDeadline("workflow", now, options.leaseMilliseconds),
      phase ? JSON.stringify({ phase }) : null,
      job.contract.inputHash,
    ],
  );
}

type Outcome = JobOutcome & { sources?: unknown[]; reportHash?: string };
type Finish = (
  status: FinalStatus,
  outcome: Outcome | null,
  error?: string | null,
) => Promise<WorkflowJob>;
class LostLease extends Error {}

export async function acceptWorkflowJob(
  options: Options,
  job: WorkflowJob,
  accept: (
    tx: RecordTransaction,
    finish: Finish,
    historical: boolean,
  ) => Promise<WorkflowJob>,
): Promise<WorkflowJob> {
  const { database, dependencies: deps, workerId } = options;
  let committed = false;
  const signal = {
    area:
      job.kind === "evaluate"
        ? ("evaluation" as const)
        : job.kind === "generate"
          ? ("build" as const)
          : ("worker" as const),
    operation: job.kind,
    job: job.id,
    attempt: job.contract.attempt,
    request: job.requestId ?? undefined,
    workflow: job.workflowVersionId,
  };
  try {
    const result = await recordTransaction(database, deps, async (tx) => {
      await tx.query(
        "select id from workflow_versions where id=$1 for no key update",
        [job.workflowVersionId],
      );
      const current = await readRow(tx, job.id);
      const historical =
        job.kind === "evaluate" &&
        current.status === "cancelled" &&
        current.revision === job.revision + 1 &&
        current.worker_id === workerId &&
        current.input_hash === job.contract.inputHash &&
        liveLease(current.superseded_until, deps.clock.now());
      if (!historical && !owns(current, job, options)) return toJob(current);
      const finish: Finish = async (status, outcome, error = null) => {
        const now = deps.clock.now();
        if (historical) {
          if (
            status !== "cancelled" ||
            !liveLease(current.superseded_until, now)
          )
            throw new LostLease();
          await tx.query(
            "update workflow_jobs set superseded_until=null where id=$1",
            [job.id],
          );
          return toJob(current);
        }
        const row = (
          await tx.query<JobRow>(
            `update workflow_jobs set status=$2,outcome=$3::jsonb,error=$4,finished_at=$5,
            lease_until=null, revision=revision+1,
            progress=case when kind='evaluate' then '{"phase":"finished"}'::jsonb else progress end
            where id=$1 and worker_id=$6 and revision=$7 and status='running' and lease_until>$5 and input_hash=$8
            returning ${JOB_COLUMNS}`,
            [
              job.id,
              status,
              outcome === null ? null : JSON.stringify(outcome),
              error === null ? null : boundedFailure(error),
              now,
              workerId,
              job.revision,
              job.contract.inputHash,
            ],
          )
        ).rows[0];
        if (!row) throw new LostLease();
        committed = true;
        const completed = toJob(row);
        await jobActivity(tx, deps, completed.contract, workerId, row.error);
        return completed;
      };
      return accept(tx, finish, historical);
    });
    observe({
      ...signal,
      outcome: !committed
        ? "stale"
        : result.status === "succeeded"
          ? "accepted"
          : result.status === "queued"
            ? "retry"
            : "failed",
      durationMs:
        Date.parse(result.finishedAt ?? "") - Date.parse(job.startedAt ?? ""),
    });
    return result;
  } catch (error) {
    observe({
      ...signal,
      outcome: error instanceof LostLease ? "stale" : "failed",
    });
    if (!(error instanceof LostLease)) throw error;
    return toJob(await readRow(database, job.id));
  }
}

export function retryWorkflowJob(options: Options, job: WorkflowJob) {
  return acceptWorkflowJob(options, job, async (tx, finish, historical) => {
    const now = options.dependencies.clock.now();
    const next = retryAt("workflow", job.contract.attempt, now);
    const reason = "Worker transaction failed";
    if (historical) throw new LostLease();
    await setSourceStatus(tx, job.id, next ? "queued" : "failed", now);
    if (!next) return finish("failed", null, reason);
    const row = (
      await tx.query<JobRow>(
        `update workflow_jobs set status='queued',retry_at=$2,error=$3,lease_until=null,
       worker_id=null,revision=revision+1 where id=$1 and status='running' and revision=$4
       and worker_id=$5 and lease_until>$6 returning ${JOB_COLUMNS}`,
        [job.id, next, reason, job.revision, options.workerId, now],
      )
    ).rows[0];
    if (!row) throw new LostLease();
    const scheduled = toJob(row);
    await jobActivity(
      tx,
      options.dependencies,
      scheduled.contract,
      options.workerId,
      reason,
    );
    return scheduled;
  });
}

export async function cancelWorkflowJobs(
  tx: Queryable,
  deps: ServiceDependencies,
  actor: AuditWriteContext,
  versionId: string,
  kind: WorkflowJob["kind"],
  reason: string,
) {
  const cancelled = await tx.query<JobRow>(
    `update workflow_jobs set status='cancelled',error=$3,finished_at=$2,lease_until=null,retry_at=null,revision=revision+1
      where workflow_version_id=$1 and kind=$4 and (status='queued' or (status='running' and kind<>'source-check'))
      returning ${JOB_COLUMNS}`,
    [versionId, deps.clock.now(), boundedFailure(reason), kind],
  );
  const action = {
    "source-check": "workflow_source_check.cancelled",
    init: "workflow_initialization.cancelled",
    generate: "workflow_generation.cancelled",
    evaluate: "workflow_evaluation.cancelled",
  }[kind];
  for (const job of cancelled.rows)
    await records(tx, deps).audit({
      actor,
      channel: actor.channel,
      action,
      target: { type: "workflow_job", id: job.id },
      before: { revision: job.revision - 1, hash: job.input_hash },
      after: { revision: job.revision, hash: job.result_hash },
      reason: job.error,
      requestId: actor.requestId,
    });
}
