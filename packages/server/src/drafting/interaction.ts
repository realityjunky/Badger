import { canonicalHash } from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import {
  dispatchFindingWork,
  findingAssignmentCurrent,
  recordFindingResponse,
  readFindings,
  writeWorkingFiles,
} from "../findings.js";
import type { AuthorizedRequest } from "../http/authorized-request.js";
import { RequestError } from "../http/errors.js";
import { fields, textInput } from "../questionnaire/model.js";
import {
  auditJob,
  renewDraftingJob,
  requireLease,
  type DraftingActor,
  type DraftingJobRow,
} from "./jobs.js";
import { assessDraft } from "./assessment.js";

export async function respondToFinding(
  tx: Queryable,
  input: AuthorizedRequest,
  actor: DraftingActor,
  job: DraftingJobRow,
  workflowId: string,
  body: Record<string, unknown>,
) {
  fields(body, [
    "leaseId",
    "contextHash",
    "assessmentHash",
    "requestId",
    "action",
    "observationId",
    "findingId",
    "text",
  ]);
  const requestId = textInput(body.requestId, "requestId", 100);
  const key = "chat-" + canonicalHash([job.id, requestId]);
  const inputHash = canonicalHash({
    jobId: job.id,
    action: body.action,
    observationId: body.observationId ?? null,
    findingId: body.findingId ?? null,
    text: body.text ?? null,
    assessmentHash: body.assessmentHash,
  });
  const prior = (
    await tx.query<{ input_hash: string; response: unknown }>(
      "select input_hash,response from finding_requests where workflow_version_id=$1 and person_id=$2 and request_id=$3",
      [job.workflow_version_id, actor.personId, key],
    )
  ).rows[0];
  if (prior) {
    if (prior.input_hash !== inputHash)
      throw new RequestError(
        409,
        "This request ID was used for a different response.",
      );
    return { receipt: prior.response };
  }
  if (job.status === "claimed") {
    if (job.staged || job.lease_kind !== "agent")
      throw new RequestError(409, "Another editing session owns this job.");
    requireLease(actor, job, body.leaseId, body.contextHash);
  } else if (
    !["submitted", "cancelled"].includes(job.status) ||
    body.action === "save-working-files"
  ) {
    throw new RequestError(
      409,
      "Claim the current implementation job before saving files. Read job_assessment to continue the conversation.",
    );
  }
  const assessment = await assessDraft(tx, job, actor, input.blobs);
  if (assessment.assessmentHash !== body.assessmentHash)
    throw new RequestError(
      409,
      "The assessment changed. Read job_assessment and review the current choices.",
    );
  const version = job.workflow_version_id;
  const view = await readFindings(tx, version);
  let receipt: unknown;
  if (body.action === "save-working-files") {
    const draft = job.review_result ?? job.result;
    if (
      job.kind !== "implement-finding" ||
      !draft ||
      !("implementation" in draft) ||
      !findingAssignmentCurrent(job, view)
    )
      throw new RequestError(
        409,
        "Read the current implementation assignment and save its patch first.",
      );
    await writeWorkingFiles(
      tx,
      input.dependencies,
      actor,
      job,
      draft,
      "Engineer requested a working package file change in the agent session. Build a fresh candidate.",
    );
    await auditJob(
      tx,
      input.dependencies,
      actor,
      job,
      "working-files-saved",
      job.revision,
      "Engineer-directed working file save",
    );
    receipt = {
      action: body.action,
      jobId: job.id,
      resultHash: assessment.resultHash,
      paths: draft.implementation.changes.map((change) => change.path),
      next: "Build a fresh candidate with the working files.",
    };
  } else {
    const item = assessment.findings.find(
      (f) =>
        f.observationId === body.observationId &&
        f.findingId === body.findingId,
    );
    if (
      !item?.findingId ||
      !view.observations.some(
        (report) => report.id === item.observationId && report.current,
      )
    )
      throw new RequestError(
        409,
        "Choose a finding in this job's latest saved report.",
      );
    if (
      body.action === "implement" ||
      body.action === "revise-lane" ||
      body.action === "verify"
    ) {
      if (body.action === "revise-lane" && item.route !== "lane")
        throw new RequestError(
          400,
          "Choose a finding assigned to an authoring lane.",
        );
      if (
        body.action === "implement" &&
        item.route !== "implementation" &&
        item.route !== "lane"
      )
        throw new RequestError(
          400,
          "Choose an implementation or authoring lane finding.",
        );
      if (
        body.action !== "verify" &&
        item.route === "lane" &&
        (!view.protocolHash ||
          !job.package_id ||
          view.packageId !== job.package_id)
      )
        throw new RequestError(
          409,
          "The package changed. Read the current candidate's findings before requesting a lane revision.",
        );
      receipt = await dispatchFindingWork(
        tx,
        input.dependencies,
        actor,
        workflowId,
        version,
        {
          findingIds: [item.findingId],
          ...(body.action !== "verify" && {
            observationId: item.observationId,
          }),
          ...(body.action === "verify" && { kind: "verify-finding" }),
        },
        view,
        input.config,
        true,
      );
    } else {
      receipt = await recordFindingResponse(
        tx,
        input.dependencies,
        actor,
        job,
        { findingId: item.findingId, observationId: item.observationId },
        body.action,
        body.text,
        view,
      );
    }
  }
  if (job.status === "claimed" && body.action !== "save-working-files")
    await renewDraftingJob(tx, input.dependencies, job, true);
  await tx.query("insert into finding_requests values($1,$2,$3,$4,$5)", [
    version,
    actor.personId,
    key,
    inputHash,
    JSON.stringify(receipt),
  ]);
  return { receipt };
}
