import type { z } from "zod";
import type {
  WorkflowContinuation,
  WorkflowRunReport,
  WorkflowStartRequirements,
  WorkflowExecutionIdentity,
  WorkflowPendingAction,
} from "./types.js";
import { canonicalJson } from "../util.js";
import { parsePendingActionValue } from "../engine/run-store.js";
import {
  parseWorkflowFinding,
  parseWorkflowFindingSummary,
} from "./findings.js";
import { parseWorkflowRuntimeExecutionIdentity } from "./execution.js";
import {
  parseWorkflowFinalizationPreview,
  parseWorkflowFinalizationState,
} from "./finalization.js";
import { parseWorkflowRepairEpisode } from "./repair.js";
import { parseWorkflowVerificationReceiptReference } from "./verification-receipts.js";
import { parseWorkflowContentSnapshotReference } from "./snapshots.js";
import { WORKFLOW_RUN_SNAPSHOT_BOUNDS as bounds } from "./report-bounds.js";
import {
  workflowRuntimeSchemas as schemas,
  assertWorkflowRuntimeObservation,
  assertWorkflowRuntimeEvents,
  WorkflowRuntimeReportConflict,
} from "./schema.js";
export { WorkflowRuntimeReportConflict } from "./schema.js";
import { negotiateWorkflowRuntimeContract } from "./wire.js";

export type WorkflowRuntimeRecoveryNotice = z.infer<typeof schemas.recovery>;
export type WorkflowRuntimeRecoveryQueue = z.infer<typeof schemas.queue>;
export type WorkflowRuntimeTrajectoryPage = z.infer<typeof schemas.trajectory>;

function parse<Schema extends z.ZodType>(
  schema: Schema,
  value: unknown,
): z.infer<Schema> {
  const result = schema.safeParse(value);
  if (!result.success) {
    const issue = result.error.issues[0];
    throw new Error(
      `Invalid WorkflowRuntime record at ${issue.path.join(".") || "root"} (${issue.code})`,
    );
  }
  return result.data;
}
function bounded(value: unknown, limit: number) {
  if (Buffer.byteLength(JSON.stringify(value) ?? "") > limit)
    throw new Error(`WorkflowRuntime payload exceeds ${limit} bytes`);
}
export function parseWorkflowRuntimeRecoveryNotice(value: unknown) {
  const notice = parse(schemas.recovery, value);
  if (notice.recoveries?.length && notice.revision === undefined)
    throw new Error("Recovery outcomes require a revision");
  return notice;
}
export function parseWorkflowRuntimeRecoveryQueue(value: unknown) {
  const queue = parse(schemas.queue, value);
  if (queue.required && !queue.noticeId)
    throw new Error("Missing recovery notice ID");
  return queue;
}
export function parseWorkflowRuntimeStartRequirements(
  value: unknown,
): WorkflowStartRequirements {
  bounded(value, bounds.maxBytes);
  const requirements = parse(schemas.startRequirements, value);
  if (
    requirements.entryPoints?.some(
      (point) => point.minSources > point.maxSources,
    )
  )
    throw new Error("Invalid entry point limits");
  return requirements;
}
export function parseWorkflowRuntimePendingAction(
  value: unknown,
): WorkflowPendingAction {
  bounded(value, bounds.maxBytes);
  parse(schemas.pendingAction, value);
  return parsePendingActionValue(value);
}
export function parseWorkflowRuntimeEvent(value: unknown, runId: string) {
  bounded(value, bounds.maxEventBytes);
  const event = parse(schemas.event, value);
  if (event.runId !== runId)
    throw new Error("Event belongs to a different Run");
  return event;
}
export function parseWorkflowRuntimeTrajectoryPage(value: unknown) {
  const page = parse(schemas.trajectory, value);
  assertWorkflowRuntimeEvents(
    page.events,
    page.runId,
    page.afterSequence,
    page.lastSequence,
  );
  for (const event of page.events)
    if (event.data.runtimeIdentity !== undefined)
      parseWorkflowRuntimeExecutionIdentity(event.data.runtimeIdentity);
  if (!page.events.length && page.afterSequence < page.lastSequence)
    throw new Error("Missing Run trajectory events");
  return page;
}

function checkModel(
  model: WorkflowRunReport["projection"] | WorkflowContinuation,
) {
  const {
    execution,
    runId,
    revision,
    findings,
    findingSummary,
    pendingAction,
  } = model;
  parseWorkflowRuntimeExecutionIdentity(execution);
  if (pendingAction) parsePendingActionValue(pendingAction);
  if (model.repair) parseWorkflowRepairEpisode(model.repair);
  if (model.finalization) parseWorkflowFinalizationState(model.finalization);
  findings.forEach(parseWorkflowFinding);
  parseWorkflowFindingSummary(findingSummary);
  if (
    findingSummary.returned !== findings.length ||
    findingSummary.encodedBytes !== Buffer.byteLength(JSON.stringify(findings))
  )
    throw new Error("Run finding counts are inconsistent");
  for (const receipt of [
    ...model.decisionReceipts,
    ...model.verificationReceipts,
  ]) {
    if (
      receipt.runId !== runId ||
      receipt.protocolHash !== execution.protocolHash ||
      receipt.packageHash !== execution.packageHash ||
      receipt.snapshotHash !== execution.snapshotHash ||
      receipt.revision > revision
    )
      throw new Error("Run receipt identity mismatch");
    if ("execution" in receipt) {
      if (!execution.durabilityProfile)
        throw new Error("Verification receipts require a durability profile");
      parseWorkflowVerificationReceiptReference(
        receipt,
        execution.durabilityProfile,
      );
      if (canonicalJson(receipt.execution) !== canonicalJson(execution))
        throw new Error("Verification receipt execution mismatch");
    } else if (
      receipt.resultingRevision !== receipt.revision + 1 ||
      receipt.resultingRevision > revision
    )
      throw new Error("Decision Receipt revision mismatch");
  }
  for (const snapshot of model.contentSnapshots)
    parseWorkflowContentSnapshotReference(snapshot);
  for (const producer of [
    ...model.artifactSelections,
    ...model.artifactVersions.map((entry) => entry.producer),
    ...model.artifactVersions.flatMap((entry) =>
      entry.receipt ? [entry.receipt.producer] : [],
    ),
    ...("artifactReceipts" in model
      ? model.artifactReceipts.map((entry) => entry.producer)
      : []),
  ])
    if (producer.runId !== runId || producer.revision > revision)
      throw new Error("Artifact receipt belongs to another Run or revision");
}

export function parseWorkflowRuntimeContinuation(value: unknown) {
  bounded(value, bounds.maxBytes);
  const model = parse(schemas.continuation, value) as WorkflowContinuation;
  checkModel(model);
  if (model.finalizationPreview)
    parseWorkflowFinalizationPreview(model.finalizationPreview);
  return model;
}

export function parseWorkflowRuntimeReport(
  value: unknown,
  expected: {
    runId?: string;
    execution?: WorkflowExecutionIdentity;
    minimumRevision?: number;
    afterSequence?: number;
    lastSequence?: number;
  } = {},
): WorkflowRunReport {
  bounded(value, bounds.maxReportRequestBytes);
  let report: WorkflowRunReport;
  if (value && typeof value === "object" && "kind" in value) {
    const envelope = parse(schemas.envelope, value);
    if (!negotiateWorkflowRuntimeContract(envelope).compatible)
      throw new Error("Unsupported Runtime Contract capabilities");
    report = envelope.report as WorkflowRunReport;
  } else report = parse(schemas.report, value) as WorkflowRunReport;
  const { projection, continuation, events, lastSequence } = report;
  checkModel(continuation);
  checkModel(projection);
  assertWorkflowRuntimeObservation(projection, continuation, expected);
  const { runId, execution } = continuation;
  if (
    expected.lastSequence !== undefined &&
    expected.lastSequence !== lastSequence
  )
    throw new WorkflowRuntimeReportConflict("Run report sequence mismatch");
  const summary = projection.historySummary;
  if (
    summary &&
    (summary.returned !== projection.history.length ||
      summary.total !== summary.returned + summary.omitted)
  )
    throw new Error("Inconsistent outcome history summary");
  const after = expected.afterSequence ?? lastSequence - events.length;
  if (
    after < 0 ||
    !Number.isSafeInteger(after) ||
    after + events.length !== lastSequence
  )
    throw new Error("Invalid Run report cursor");
  assertWorkflowRuntimeEvents(events, runId, after, lastSequence, execution);
  const ref = continuation.finalizationPreviewRef;
  const preview =
    report.finalizationPreview ?? continuation.finalizationPreview;
  if (
    Boolean(ref) !== Boolean(report.finalizationPreview) ||
    (ref &&
      (continuation.finalizationPreview ||
        ref.planHash !== preview?.planHash ||
        ref.operationCount !== preview.operations.length))
  )
    throw new Error("Invalid detached finalization preview");
  if (preview) {
    bounded(preview, bounds.maxFinalizationPreviewBytes);
    parseWorkflowFinalizationPreview(preview);
    if (
      preview.runId !== runId ||
      canonicalJson(preview.execution) !== canonicalJson(execution) ||
      preview.planHash !== continuation.pendingAction?.finalization?.planHash
    )
      throw new Error("Finalization preview is for another Run or action");
  }
  return structuredClone(report);
}

export function redactWorkflowRuntimeContract(report: WorkflowRunReport) {
  const { continuation, lastSequence } = parseWorkflowRuntimeReport(report);
  const { revision, disposition, execution, findings, findingSummary } =
    continuation;
  return {
    lastSequence,
    revision,
    disposition,
    runtimeBuildId: execution.runtimeBuildId ?? null,
    protocolHash: execution.protocolHash,
    packageHash: execution.packageHash,
    snapshotHash: execution.snapshotHash,
    findings: findings.map(
      ({ code, severity, requiredAction, requiresUserDecision }) => ({
        code,
        severity,
        requiredAction,
        requiresUserDecision,
      }),
    ),
    findingSummary,
  };
}
