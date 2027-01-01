import type { TrialRunReport } from "@realityjunky/badger";
import type { WriteContext } from "./audit.js";
import type { Queryable } from "./database/database.js";
import type { ServiceDependencies } from "./dependencies.js";
import { RequestError } from "./http/errors.js";
import type { RecordTransaction } from "./records.js";
import { lockBlobStore, type BlobStore } from "./skills/blobs.js";
import { toIsoString } from "./util.js";

export interface TrialRunRow {
  id: string;
  workflow_id: string;
  publication_id: string;
  package_hash: string;
  report_hash: string;
  host: string;
  passed: boolean;
  report: TrialRunReport | string;
  transcript_blob_id: string;
  submitted_by: string;
  submitted_at: string | Date;
  submitted_by_name: string | null;
  accepted_by: string | null;
  accepted_by_name: string | null;
  accepted_at: string | Date | null;
}

export interface TrialPublication {
  id: string;
  workflow_version_id: string;
  package_hash: string;
}

const SELECT = `select t.id, t.workflow_id, t.publication_id, t.package_hash, t.report_hash, t.host, t.passed,
  t.report, t.transcript_blob_id, t.submitted_by, t.created_at as submitted_at,
  sp.display_name as submitted_by_name, t.accepted_by, ap.display_name as accepted_by_name, t.accepted_at
  from publication_trial_runs t
  left join people sp on sp.id = t.submitted_by
  left join people ap on ap.id = t.accepted_by`;

export function trialView(row: TrialRunRow) {
  const accepted = row.accepted_at !== null && row.accepted_by !== null;
  return {
    id: row.id,
    workflowId: row.workflow_id,
    publicationId: row.publication_id,
    packageHash: row.package_hash,
    reportHash: row.report_hash,
    host: row.host,
    passed: row.passed,
    submittedById: row.submitted_by,
    submittedByName: row.submitted_by_name ?? row.submitted_by,
    submittedAt: toIsoString(row.submitted_at),
    acceptedById: accepted ? row.accepted_by : null,
    acceptedByName: accepted ? (row.accepted_by_name ?? row.accepted_by) : null,
    acceptedAt: accepted ? toIsoString(row.accepted_at!) : null,
  };
}

export function trialReport(row: TrialRunRow): TrialRunReport {
  return (
    typeof row.report === "string" ? JSON.parse(row.report) : row.report
  ) as TrialRunReport;
}

/** The report does not carry a verdict; it is derived from the recorded run. */
export function trialPassed(report: TrialRunReport): boolean {
  return (
    report.agent.exitCode === 0 &&
    !report.agent.timedOut &&
    report.expectations.every((expectation) => expectation.pass)
  );
}

export async function requirePublication(
  tx: Queryable,
  workflowId: string,
  publicationId: string,
): Promise<TrialPublication> {
  const row = (
    await tx.query<TrialPublication>(
      `select p.id, p.workflow_version_id, p.package_hash
         from published_packages p join workflow_versions v on v.id = p.workflow_version_id
        where v.workflow_id = $1 and p.id = $2`,
      [workflowId, publicationId],
    )
  ).rows[0];
  if (row === undefined)
    throw new RequestError(404, "No such published package");
  return row;
}

export async function listTrialRuns(
  tx: Queryable,
  workflowId: string,
  publicationId: string,
) {
  const publication = await requirePublication(tx, workflowId, publicationId);
  const rows = await tx.query<TrialRunRow>(
    `${SELECT} where t.publication_id = $1 and t.workflow_id = $2
      order by t.created_at desc, t.id desc`,
    [publication.id, workflowId],
  );
  return rows.rows.map(trialView);
}

export async function readTrialRunRow(
  tx: Queryable,
  workflowId: string,
  publicationId: string,
  trialId: string,
  lock = false,
): Promise<TrialRunRow> {
  if (lock) {
    const locked = await tx.query(
      `select id from publication_trial_runs
        where id = $1 and publication_id = $2 and workflow_id = $3 for update`,
      [trialId, publicationId, workflowId],
    );
    if (locked.rows.length === 0)
      throw new RequestError(404, "No such trial run");
  }
  const row = (
    await tx.query<TrialRunRow>(
      `${SELECT} where t.id = $1 and t.publication_id = $2 and t.workflow_id = $3`,
      [trialId, publicationId, workflowId],
    )
  ).rows[0];
  if (row === undefined) throw new RequestError(404, "No such trial run");
  return row;
}

async function trialByReportHash(
  tx: Queryable,
  publicationId: string,
  reportHash: string,
) {
  return (
    await tx.query<TrialRunRow>(
      `${SELECT} where t.publication_id = $1 and t.report_hash = $2`,
      [publicationId, reportHash],
    )
  ).rows[0];
}

function uniqueViolation(error: unknown): boolean {
  return (
    typeof error === "object" &&
    error !== null &&
    "code" in error &&
    error.code === "23505"
  );
}

export interface SubmitTrialInput {
  workflowId: string;
  publication: TrialPublication;
  report: TrialRunReport;
  transcript: Buffer;
}

/**
 * Stores a validated trial run for one publication. A repeat submission of the
 * same report returns the trial already recorded, as Skill upload does.
 */
export async function submitTrialRun(
  tx: RecordTransaction,
  deps: ServiceDependencies,
  blobs: BlobStore,
  context: WriteContext,
  input: SubmitTrialInput,
) {
  const { workflowId, publication, report, transcript } = input;
  await lockBlobStore(tx);
  const existing = await trialByReportHash(
    tx,
    publication.id,
    report.reportHash,
  );
  if (existing !== undefined) return { created: false, row: existing };
  const blobId = await blobs.put(transcript);
  const id = deps.ids.next();
  const passed = trialPassed(report);
  try {
    await tx.query(
      `insert into publication_trial_runs
        (id, workflow_id, publication_id, package_hash, report_hash, host, passed,
         report, transcript_blob_id, submitted_by, created_at)
       values ($1, $2, $3, $4, $5, $6, $7, $8::jsonb, $9, $10, $11)`,
      [
        id,
        workflowId,
        publication.id,
        publication.package_hash,
        report.reportHash,
        report.host,
        passed,
        JSON.stringify(report),
        blobId,
        context.personId,
        deps.clock.now(),
      ],
    );
  } catch (error) {
    if (uniqueViolation(error)) {
      const raced = await trialByReportHash(
        tx,
        publication.id,
        report.reportHash,
      );
      if (raced !== undefined) return { created: false, row: raced };
    }
    throw error;
  }
  const row = await readTrialRunRow(tx, workflowId, publication.id, id);
  await tx.audit({
    actor: context,
    channel: context.channel,
    action: "publication_trial.submitted",
    target: {
      type: "publication-trial",
      id,
      label: `${report.host} trial for ${publication.id}`,
    },
    before: null,
    after: { revision: 1, hash: report.reportHash },
    reason: `Submitted a ${passed ? "passed" : "failed"} trial run for this publication`,
    requestId: context.requestId,
  });
  await tx.notifyRoles(
    publication.workflow_version_id,
    "publication",
    "trial-submitted",
    id,
    ["Workflow owner"],
  );
  return { created: true, row };
}

export async function acceptTrialRun(
  tx: RecordTransaction,
  deps: ServiceDependencies,
  context: WriteContext,
  publication: TrialPublication,
  row: TrialRunRow,
) {
  if (row.accepted_at !== null && row.accepted_by !== null)
    return { changed: false, row };
  const now = deps.clock.now();
  await tx.query(
    `update publication_trial_runs set accepted_by = $2, accepted_at = $3 where id = $1`,
    [row.id, context.personId, now],
  );
  await tx.query(
    `update inbox_items set state = 'done', revision = revision + 1, updated_at = $3
      where workflow_version_id = $1 and kind = 'trial-submitted' and event_id = $2
        and state <> 'done'`,
    [publication.workflow_version_id, row.id, now],
  );
  await tx.audit({
    actor: context,
    channel: context.channel,
    action: "publication_trial.accepted",
    target: {
      type: "publication-trial",
      id: row.id,
      label: `${row.host} trial for ${publication.id}`,
    },
    before: { revision: 1, hash: row.report_hash },
    after: { revision: 2, hash: row.report_hash },
    reason:
      "Workflow owner or Administrator accepted this trial run as publication evidence",
    requestId: context.requestId,
  });
  return {
    changed: true,
    row: await readTrialRunRow(tx, row.workflow_id, row.publication_id, row.id),
  };
}
