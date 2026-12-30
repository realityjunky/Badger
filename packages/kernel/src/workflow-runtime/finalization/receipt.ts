import {
  readOptionalEngineRunText,
  writeEngineRunText,
} from "../../engine/protected-run-file.js";
import type {
  WorkflowDurabilityProfile,
  WorkflowFinalizationOperationReceipt,
  WorkflowFinalizationReceipt,
  WorkflowFinalizationReceiptReference,
} from "../../types.js";
import { sha256, stableValue } from "../../util.js";
import { parseExecutionIdentity } from "../execution.js";

import {
  WORKFLOW_FINALIZATION_MAX_EVENTS,
  WORKFLOW_FINALIZATION_MAX_OPERATIONS,
  WORKFLOW_FINALIZATION_RECEIPT_DIRECTORY,
  WORKFLOW_FINALIZATION_SCHEMA_VERSION,
  assertKnownFields,
  boundedHash,
  boundedText,
  isRecord,
  nonNegativeInteger,
  nullableHash,
  parseCleanup,
  parseConfirmationRecord,
  parseOperationState,
  parseTimestamp,
  parseTransactionEvent,
  receiptCleanupEntries,
  safeId,
  validateCleanupEntries,
} from "./schema.js";
import {
  WorkflowFinalizationConflictError,
  cleanupMissingIsExpectedFor,
  normalizePath,
  receiptMaxBytes,
  sameStableValue,
} from "./shared.js";
import type {
  WorkflowFinalizationTransaction,
  WorkflowFinalizationTransactionOperation,
} from "./transaction.js";

function parseOperationReceipt(
  value: unknown,
  index: number,
): WorkflowFinalizationOperationReceipt {
  const label = `Workflow finalization operation receipt ${index}`;
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "id",
      "kind",
      "source",
      "target",
      "stagedPath",
      "backupPath",
      "quarantinePath",
      "precondition",
      "expectedPostState",
      "observedPostState",
      "status",
    ]),
    label,
  );
  if (
    value.kind !== "write" &&
    value.kind !== "remove" &&
    value.kind !== "move"
  ) {
    throw new Error(`${label}.kind is invalid`);
  }
  if (value.status !== "committed" && value.status !== "rolled-back") {
    throw new Error(`${label}.status is invalid`);
  }
  return {
    id: safeId(value.id, `${label}.id`),
    kind: value.kind,
    source:
      value.source === null || value.source === undefined
        ? null
        : normalizePath(value.source, `${label}.source`),
    target: normalizePath(value.target, `${label}.target`),
    stagedPath:
      value.stagedPath === null || value.stagedPath === undefined
        ? null
        : normalizePath(value.stagedPath, `${label}.stagedPath`),
    backupPath:
      value.backupPath === null || value.backupPath === undefined
        ? null
        : normalizePath(value.backupPath, `${label}.backupPath`),
    quarantinePath:
      value.quarantinePath === null || value.quarantinePath === undefined
        ? null
        : normalizePath(value.quarantinePath, `${label}.quarantinePath`),
    precondition: parseOperationState(
      value.precondition,
      `${label}.precondition`,
    ),
    expectedPostState: parseOperationState(
      value.expectedPostState,
      `${label}.expectedPostState`,
    ),
    observedPostState: parseOperationState(
      value.observedPostState,
      `${label}.observedPostState`,
    ),
    status: value.status,
  };
}

export function parseFinalizationReceipt(
  value: unknown,
): WorkflowFinalizationReceipt {
  const label = "Workflow finalization receipt";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "kind",
      "receiptId",
      "receiptHash",
      "transactionId",
      "runId",
      "revision",
      "resultingRevision",
      "planHash",
      "execution",
      "contentSnapshotHash",
      "verificationReceiptIds",
      "confirmation",
      "operations",
      "events",
      "cleanup",
      "recovery",
      "committedAt",
    ]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_FINALIZATION_SCHEMA_VERSION ||
    value.kind !== "workflow-finalization-receipt"
  ) {
    throw new Error(`${label} schema identity is invalid`);
  }
  if (
    !Array.isArray(value.verificationReceiptIds) ||
    value.verificationReceiptIds.length > 256
  ) {
    throw new Error(`${label}.verificationReceiptIds is invalid`);
  }
  const verificationReceiptIds = value.verificationReceiptIds.map((entry) =>
    boundedText(entry, `${label}.verificationReceiptIds`),
  );
  const operations = Array.isArray(value.operations)
    ? value.operations.map((entry, index) =>
        parseOperationReceipt(entry, index),
      )
    : (() => {
        throw new Error(`${label}.operations must be an array`);
      })();
  if (
    operations.length === 0 ||
    operations.length > WORKFLOW_FINALIZATION_MAX_OPERATIONS
  ) {
    throw new Error(`${label}.operations are outside their bound`);
  }
  if (
    new Set(operations.map((operation) => operation.id)).size !==
    operations.length
  ) {
    throw new Error(`${label}.operations must have unique ids`);
  }
  if (
    !Array.isArray(value.events) ||
    value.events.length === 0 ||
    value.events.length > WORKFLOW_FINALIZATION_MAX_EVENTS
  ) {
    throw new Error(`${label}.events are outside their bound`);
  }
  const events = value.events.map((entry, index) =>
    parseTransactionEvent(entry, index),
  );
  if (events.some((event, index) => event.sequence !== index + 1)) {
    throw new Error(`${label}.events must have contiguous sequences`);
  }
  if (!isRecord(value.recovery))
    throw new Error(`${label}.recovery must be an object`);
  assertKnownFields(
    value.recovery,
    new Set(["status", "crashBoundaries"]),
    `${label}.recovery`,
  );
  if (
    value.recovery.status !== "none" &&
    value.recovery.status !== "recovered" &&
    value.recovery.status !== "rolled-back"
  ) {
    throw new Error(`${label}.recovery.status is invalid`);
  }
  if (
    !Array.isArray(value.recovery.crashBoundaries) ||
    value.recovery.crashBoundaries.length > WORKFLOW_FINALIZATION_MAX_EVENTS
  ) {
    throw new Error(`${label}.recovery.crashBoundaries is invalid`);
  }
  const crashBoundaries = value.recovery.crashBoundaries.map((entry) =>
    boundedText(entry, `${label}.recovery.crashBoundaries`),
  );
  const cleanup =
    value.cleanup === undefined
      ? { status: "completed" as const, entries: [] }
      : parseCleanup(value.cleanup, `${label}.cleanup`);
  if (value.cleanup !== undefined) {
    validateCleanupEntries(receiptCleanupEntries(operations), cleanup, label);
  }
  const receipt: WorkflowFinalizationReceipt = {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-receipt",
    receiptId: safeId(value.receiptId, `${label}.receiptId`),
    receiptHash: boundedHash(value.receiptHash, `${label}.receiptHash`),
    transactionId: safeId(value.transactionId, `${label}.transactionId`),
    runId: boundedText(value.runId, `${label}.runId`),
    revision: nonNegativeInteger(value.revision, `${label}.revision`),
    resultingRevision: nonNegativeInteger(
      value.resultingRevision,
      `${label}.resultingRevision`,
    ),
    planHash: boundedHash(value.planHash, `${label}.planHash`),
    execution: parseExecutionIdentity(value.execution),
    contentSnapshotHash: nullableHash(
      value.contentSnapshotHash,
      `${label}.contentSnapshotHash`,
    ),
    verificationReceiptIds: [...verificationReceiptIds].sort((left, right) =>
      left.localeCompare(right),
    ),
    confirmation:
      value.confirmation === null
        ? (() => {
            throw new Error(`${label}.confirmation is required`);
          })()
        : parseConfirmationRecord(value.confirmation, `${label}.confirmation`),
    operations,
    events,
    cleanup,
    recovery: { status: value.recovery.status, crashBoundaries },
    committedAt: parseTimestamp(value.committedAt, `${label}.committedAt`),
  };
  if (
    cleanup.entries.some(
      (entry) =>
        entry.status === "missing" &&
        !cleanupMissingIsExpectedFor(operations, events, entry),
    )
  ) {
    throw new Error(`${label} cleanup missing identity is ambiguous`);
  }
  if (receipt.confirmation.planHash !== receipt.planHash) {
    throw new Error(`${label} confirmation plan identity is invalid`);
  }
  const expectedOperationStatus =
    receipt.recovery.status === "rolled-back" ? "rolled-back" : "committed";
  for (const operation of receipt.operations) {
    if (operation.status !== expectedOperationStatus) {
      throw new Error(`${label} operation status does not match recovery`);
    }
    const expectedObservedState =
      expectedOperationStatus === "rolled-back"
        ? operation.precondition
        : operation.expectedPostState;
    if (!sameStableValue(operation.observedPostState, expectedObservedState)) {
      throw new Error(`${label} operation observed state is invalid`);
    }
  }
  const { receiptHash: _receiptHash, ...withoutHash } = receipt;
  if (
    sha256(JSON.stringify(stableValue(withoutHash))) !== receipt.receiptHash
  ) {
    throw new Error(`${label} hash is not canonical`);
  }
  return receipt;
}

function receiptRelativePath(receiptHash: string): string {
  return `${WORKFLOW_FINALIZATION_RECEIPT_DIRECTORY}/${receiptHash}.json`;
}

function receiptReference(
  receipt: WorkflowFinalizationReceipt,
): WorkflowFinalizationReceiptReference {
  return {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-receipt-reference",
    receiptId: receipt.receiptId,
    receiptHash: receipt.receiptHash,
    transactionId: receipt.transactionId,
    planHash: receipt.planHash,
    runId: receipt.runId,
    revision: receipt.revision,
    resultingRevision: receipt.resultingRevision,
    status:
      receipt.recovery.status === "rolled-back" ? "rolled-back" : "committed",
  };
}

export function workflowFinalizationReceiptReference(
  receipt: WorkflowFinalizationReceipt,
): WorkflowFinalizationReceiptReference {
  return receiptReference(receipt);
}

export function receiptOperation(
  operation: WorkflowFinalizationTransactionOperation,
  status: "committed" | "rolled-back",
): WorkflowFinalizationOperationReceipt {
  const precondition = operation.precondition;
  const expectedPostState = operation.expectedPostState;
  return {
    id: operation.id,
    kind: operation.kind,
    source: operation.source,
    target: operation.target,
    stagedPath: operation.stagedPath,
    backupPath: operation.backupPath,
    quarantinePath: operation.quarantinePath,
    precondition: structuredClone(precondition),
    expectedPostState: structuredClone(expectedPostState),
    observedPostState:
      status === "committed"
        ? structuredClone(expectedPostState)
        : structuredClone(precondition),
    status,
  };
}

export function buildFinalizationReceipt(
  transaction: WorkflowFinalizationTransaction,
  status: "committed" | "rolled-back",
): WorkflowFinalizationReceipt {
  const base = {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-receipt" as const,
    transactionId: transaction.transactionId,
    runId: transaction.runId,
    revision: transaction.revision,
    resultingRevision: transaction.resultingRevision,
    planHash: transaction.plan.planHash,
    execution: structuredClone(transaction.execution),
    contentSnapshotHash: transaction.plan.contentSnapshotHash,
    verificationReceiptIds: [...transaction.plan.verificationReceiptIds],
    confirmation: structuredClone(transaction.confirmation),
    operations: transaction.operations.map((operation) =>
      receiptOperation(operation, status),
    ),
    events: structuredClone(transaction.events),
    cleanup: structuredClone(transaction.cleanup),
    recovery: structuredClone(transaction.recovery),
    committedAt: transaction.createdAt,
  };
  const receiptId = `workflow-finalization-receipt-${sha256(
    JSON.stringify(stableValue(base)),
  ).slice(0, 24)}`;
  const withId = { ...base, receiptId };
  const receiptHash = sha256(JSON.stringify(stableValue(withId)));
  return { ...withId, receiptHash };
}

export async function publishReceipt(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  receipt: WorkflowFinalizationReceipt,
): Promise<void> {
  const serialized = `${JSON.stringify(stableValue(receipt), null, 2)}\n`;
  if (Buffer.byteLength(serialized, "utf8") > receiptMaxBytes(profile)) {
    throw new Error(
      "Workflow finalization receipt exceeds its configured bound",
    );
  }
  const relative = receiptRelativePath(receipt.receiptHash);
  const existing = await readOptionalEngineRunText(
    runRoot,
    relative,
    receiptMaxBytes(profile),
    "Workflow finalization receipt",
  );
  if (existing !== null) {
    const parsed = parseFinalizationReceipt(JSON.parse(existing) as unknown);
    if (!sameStableValue(parsed, receipt)) {
      throw new WorkflowFinalizationConflictError([relative]);
    }
    return;
  }
  try {
    await writeEngineRunText(
      runRoot,
      relative,
      serialized,
      receiptMaxBytes(profile),
      "Workflow finalization receipt",
      { exclusive: true, maxBytes: receiptMaxBytes(profile) },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const raced = await readOptionalEngineRunText(
      runRoot,
      relative,
      receiptMaxBytes(profile),
      "Workflow finalization receipt",
    );
    if (
      raced === null ||
      !sameStableValue(parseFinalizationReceipt(JSON.parse(raced)), receipt)
    ) {
      throw new WorkflowFinalizationConflictError([relative]);
    }
  }
}

export async function readWorkflowFinalizationReceipt(
  runRoot: string,
  receiptHash: string,
  profile: WorkflowDurabilityProfile,
): Promise<WorkflowFinalizationReceipt | null> {
  const hash = boundedHash(receiptHash, "Workflow finalization receipt hash");
  const raw = await readOptionalEngineRunText(
    runRoot,
    receiptRelativePath(hash),
    receiptMaxBytes(profile),
    "Workflow finalization receipt",
  );
  if (raw === null) return null;
  try {
    const receipt = parseFinalizationReceipt(JSON.parse(raw) as unknown);
    if (receipt.receiptHash !== hash) {
      throw new Error(
        "Workflow finalization receipt hash does not match its path",
      );
    }
    if (Buffer.byteLength(raw, "utf8") > receiptMaxBytes(profile)) {
      throw new Error(
        "Workflow finalization receipt exceeds its configured bound",
      );
    }
    return receipt;
  } catch (error) {
    throw new Error("Workflow finalization receipt is malformed", {
      cause: error,
    });
  }
}
