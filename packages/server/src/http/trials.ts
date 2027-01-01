import { createHash } from "node:crypto";
import {
  TRIAL_RUN_BOUNDS,
  operationHosts,
  validateTrialRunReport,
  type TrialRunReport,
} from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import { fields } from "../questionnaire/model.js";
import { recordTransaction } from "../records.js";
import {
  acceptTrialRun,
  listTrialRuns,
  readTrialRunRow,
  requirePublication,
  submitTrialRun,
  trialReport,
  trialView,
} from "../trial-runs.js";
import { workflowCapabilities } from "../workflow-access.js";
import { readWorkflow } from "../workflows.js";
import type { AuthorizedRequest } from "./authorized-request.js";
import { readJsonBody, readMultipartBody } from "./body.js";
import { objectInput, RequestError } from "./errors.js";

const TRIALS =
  /^\/api\/v1\/workflows\/([^/]+)\/publications\/([^/]+)\/trials(?:\/([^/]+)\/(accept|report|transcript))?$/u;
const REPORT_LIMIT = 256 * 1024;
const TRANSCRIPT_LIMIT = TRIAL_RUN_BOUNDS.transcriptStreamBytes;
const MULTIPART_LIMIT = REPORT_LIMIT + TRANSCRIPT_LIMIT + 64 * 1024;

export const trialMethods = (path: string) => {
  const match = TRIALS.exec(path);
  if (!match) return null;
  if (match[3] === undefined) return "GET, HEAD, POST";
  return match[4] === "accept" ? "POST" : "GET, HEAD";
};

async function authorizeRead(
  tx: Queryable,
  input: AuthorizedRequest,
  workflowId: string,
) {
  const workflow = await readWorkflow(tx, workflowId);
  if (!workflow) throw new RequestError(404, "No such workflow");
  const capabilities = await workflowCapabilities(
    tx,
    input.access,
    input.person,
    workflow,
  );
  if (!capabilities.read)
    throw new RequestError(403, "This workflow is outside your roles");
  return capabilities;
}

function transcriptName(report: TrialRunReport): string {
  return (
    report.transcript.path.split(/[\\/]/u).filter(Boolean).pop() ??
    "transcript.log"
  );
}

function parseReport(field: Buffer): TrialRunReport {
  let value: unknown;
  try {
    value = JSON.parse(field.toString("utf8"));
  } catch {
    throw new RequestError(400, "The trial report is not valid JSON");
  }
  let report: TrialRunReport;
  try {
    report = validateTrialRunReport(value);
  } catch (error) {
    if (
      error instanceof Error &&
      error.message === "Trial run report hash does not match its contents"
    )
      throw new RequestError(400, error.message);
    throw new RequestError(
      400,
      "The trial report does not match the trial-run report schema",
    );
  }
  if (!operationHosts.includes(report.host))
    throw new RequestError(
      400,
      "The trial host is not a supported operation host",
    );
  return report;
}

async function submitTrial(
  input: AuthorizedRequest,
  workflowId: string,
  publicationId: string,
) {
  const parsed = await readMultipartBody(input.request, MULTIPART_LIMIT);
  if (!parsed.ok) throw new RequestError(parsed.status ?? 400, parsed.message);
  const reportField = parsed.fields.get("report");
  const transcriptField = parsed.fields.get("transcript");
  if (
    parsed.fields.size !== 2 ||
    reportField === undefined ||
    transcriptField === undefined
  )
    throw new RequestError(
      400,
      "Provide exactly the report and transcript form fields",
    );
  if (reportField.content.length > REPORT_LIMIT)
    throw new RequestError(413, "Trial reports are limited to 256 KiB");
  if (transcriptField.content.length > TRANSCRIPT_LIMIT)
    throw new RequestError(413, "Trial transcripts are limited to 2 MiB");
  const report = parseReport(reportField.content);
  const transcript = transcriptField.content;
  if (
    transcript.length !== report.transcript.bytes ||
    createHash("sha256").update(transcript).digest("hex") !==
      report.transcript.sha256
  )
    throw new RequestError(
      400,
      "The transcript bytes and sha256 do not match the trial report",
    );
  const outcome = await recordTransaction(
    input.database,
    input.dependencies,
    async (tx) => {
      const capabilities = await authorizeRead(tx, input, workflowId);
      if (!capabilities.submitTrial)
        throw new RequestError(
          403,
          "Only an Engineer, Operator, or Administrator submits a trial run for this workflow",
        );
      const publication = await requirePublication(
        tx,
        workflowId,
        publicationId,
      );
      if (report.workflow.packageHash !== publication.package_hash)
        throw new RequestError(
          400,
          "The trial report is for a different package hash than this publication",
        );
      return submitTrialRun(
        tx,
        input.dependencies,
        input.blobs,
        input.context,
        {
          workflowId,
          publication,
          report,
          transcript,
        },
      );
    },
  );
  input.reply.json(outcome.created ? 201 : 200, {
    trial: trialView(outcome.row),
  });
}

async function acceptTrial(
  input: AuthorizedRequest,
  workflowId: string,
  publicationId: string,
  trialId: string,
) {
  const parsed = await readJsonBody(input.request);
  if (!parsed.ok) throw new RequestError(400, parsed.message);
  const body = objectInput(parsed.value);
  fields(body, ["confirmed", "requestId"]);
  if (
    body.confirmed !== true ||
    typeof body.requestId !== "string" ||
    !/^[A-Za-z0-9._-]{1,100}$/u.test(body.requestId)
  )
    throw new RequestError(
      400,
      "Confirm trial acceptance with confirmed: true and a request ID",
    );
  const result = await recordTransaction(
    input.database,
    input.dependencies,
    async (tx) => {
      const capabilities = await authorizeRead(tx, input, workflowId);
      if (!capabilities.publish)
        throw new RequestError(
          403,
          "Only a signed-in Workflow owner or Administrator accepts a trial run",
        );
      const publication = await requirePublication(
        tx,
        workflowId,
        publicationId,
      );
      const row = await readTrialRunRow(
        tx,
        workflowId,
        publicationId,
        trialId,
        true,
      );
      const outcome = await acceptTrialRun(
        tx,
        input.dependencies,
        input.context,
        publication,
        row,
      );
      return { trial: trialView(outcome.row) };
    },
  );
  input.reply.json(200, result);
}

export async function handleTrials(input: AuthorizedRequest) {
  const methods = trialMethods(input.path)!;
  if (!methods.split(", ").includes(input.method))
    return input.reply.error(405, "invalid", "Method not allowed", {
      allow: methods,
    });
  const match = TRIALS.exec(input.path)!;
  const workflowId = decodeURIComponent(match[1]);
  const publicationId = decodeURIComponent(match[2]);
  const trialId = match[3] === undefined ? null : decodeURIComponent(match[3]);
  const action = match[4];
  if (trialId === null) {
    if (input.method === "POST")
      return submitTrial(input, workflowId, publicationId);
    const result = await input.database.transaction(async (tx) => {
      await authorizeRead(tx, input, workflowId);
      return { trials: await listTrialRuns(tx, workflowId, publicationId) };
    });
    return input.reply.json(200, result);
  }
  if (action === "accept")
    return acceptTrial(input, workflowId, publicationId, trialId);
  const row = await input.database.transaction(async (tx) => {
    await authorizeRead(tx, input, workflowId);
    await requirePublication(tx, workflowId, publicationId);
    return readTrialRunRow(tx, workflowId, publicationId, trialId);
  });
  if (action === "report") return input.reply.json(200, trialReport(row));
  const file = await input.blobs.get(row.transcript_blob_id);
  const name = transcriptName(trialReport(row));
  input.reply.send({
    status: 200,
    contentType: "application/octet-stream",
    body: file,
    headers: {
      "content-disposition": `attachment; filename*=UTF-8''${encodeURIComponent(name).replace(/['()*]/gu, (character) => `%${character.charCodeAt(0).toString(16).toUpperCase()}`)}`,
    },
  });
}
