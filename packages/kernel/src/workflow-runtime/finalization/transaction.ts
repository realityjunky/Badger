import {
  readOptionalEngineRunText,
  removeEngineRunFile,
} from "../../engine/protected-run-file.js";
import type { RuntimeIdentity } from "../../engine/types.js";
import type {
  WorkflowDurabilityProfile,
  WorkflowFinalizationDefinition,
  WorkflowFinalizationCleanup,
  WorkflowFinalizationCleanupEntry,
  WorkflowFinalizationMaterialIdentity,
  WorkflowFinalizationPlannedOperation,
  WorkflowFinalizationPreview,
  WorkflowFinalizationConfirmationRecord,
  WorkflowFinalizationReceipt,
} from "../../types.js";
import { stableValue } from "../../util.js";
import { parseExecutionIdentity } from "../execution.js";

import { applyTransactionOperation } from "./apply.js";
import { invokeFault } from "./faults.js";
import {
  parseWorkflowFinalizationPreview,
  validateWorkflowFinalizationPlanDeclaration,
} from "./preview.js";
import {
  buildFinalizationReceipt,
  parseFinalizationReceipt,
  publishReceipt,
  receiptOperation,
} from "./receipt.js";
import {
  WORKFLOW_FINALIZATION_MAX_EVENTS,
  WORKFLOW_FINALIZATION_MAX_OPERATIONS,
  WORKFLOW_FINALIZATION_SCHEMA_VERSION,
  assertKnownFields,
  boundedContent,
  boundedText,
  isRecord,
  nonNegativeInteger,
  normalizeConfirmation,
  normalizeWorkflowFinalizationDefinition,
  parseCleanup,
  parseConfirmationRecord,
  parsePlannedOperation,
  parseTimestamp,
  parseTransactionEvent,
  safeId,
  validateCleanupEntries,
} from "./schema.js";
import {
  WORKFLOW_FINALIZATION_TRANSACTION_PATH,
  WorkflowFinalizationConflictError,
  appendTransactionEvent,
  cleanupMissingIsExpectedFor,
  contentMaxBytes,
  currentOperation,
  hasTransactionEvent,
  hasTransactionPathEvent,
  joinRelative,
  materialIdentity,
  operationMatches,
  operationMaterial,
  profileBound,
  readMaterial,
  removeBaseFile,
  sameIdentity,
  sameStableValue,
  storageContentExpected,
  storagePath,
  transactionMaxBytes,
  transactionOperationContent,
  writeTransaction,
} from "./shared.js";
import type { WorkflowFinalizationEventType } from "./shared.js";

type WorkflowFinalizationTransactionStatus =
  "prepared" | "applying" | "committed" | "rolling-back" | "rolled-back";

type WorkflowFinalizationOperationStatus =
  | "pending"
  | "staged"
  | "target-quarantined"
  | "source-quarantined"
  | "target-published"
  | "verified"
  | "applying"
  | "committed"
  | "rolled-back";

export interface WorkflowFinalizationTransactionOperation extends WorkflowFinalizationPlannedOperation {
  content: string | null;
  previousSourceContent: string | null;
  previousTargetContent: string | null;
  status: WorkflowFinalizationOperationStatus;
}

export interface WorkflowFinalizationTransactionEvent {
  sequence: number;
  type: WorkflowFinalizationEventType;
  operationId: string | null;
  boundary: string;
  timestamp: string;
}

export interface WorkflowFinalizationTransaction {
  schemaVersion: 1;
  kind: "workflow-finalization-transaction";
  status: WorkflowFinalizationTransactionStatus;
  transactionId: string;
  runId: string;
  revision: number;
  resultingRevision: number;
  sourceActionId: string;
  execution: RuntimeIdentity;
  plan: WorkflowFinalizationPreview;
  operations: WorkflowFinalizationTransactionOperation[];
  confirmation: WorkflowFinalizationConfirmationRecord;
  events: WorkflowFinalizationTransactionEvent[];
  cleanup: WorkflowFinalizationCleanup;
  recovery: {
    status: "none" | "recovered" | "rolled-back";
    crashBoundaries: string[];
  };
  receipt?: WorkflowFinalizationReceipt;
  createdAt: string;
  updatedAt: string;
}

export interface WorkflowFinalizationApplyRequest {
  runRoot: string;
  baseRoot: string;
  profile: WorkflowDurabilityProfile;
  plan: WorkflowFinalizationPreview;
  definition: WorkflowFinalizationDefinition;
  execution: RuntimeIdentity;
  sourceActionId: string;
  resultingRevision: number;
  confirmation: WorkflowFinalizationConfirmationRecord;
}

export interface WorkflowFinalizationApplyResult {
  status: "committed" | "rolled-back";
  transaction: WorkflowFinalizationTransaction;
  receipt: WorkflowFinalizationReceipt;
}

export interface WorkflowFinalizationRecoveryResult {
  status: "none" | "recovered" | "blocked" | "rolled-back";
  transaction?: WorkflowFinalizationTransaction;
  unknownPaths?: string[];
  receipt?: WorkflowFinalizationReceipt;
}

export class WorkflowFinalizationTransactionPendingError extends Error {
  constructor(readonly transaction: WorkflowFinalizationTransaction) {
    super(
      "WorkflowRuntime finalization recovery is required before another mutation",
    );
    this.name = "WorkflowFinalizationTransactionPendingError";
  }
}

function parseTransactionOperation(
  value: unknown,
  index: number,
): WorkflowFinalizationTransactionOperation {
  const label = `Workflow finalization transaction operation ${index}`;
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "id",
      "kind",
      "rootId",
      "source",
      "target",
      "stagedPath",
      "backupPath",
      "quarantinePath",
      "precondition",
      "expectedPostState",
      "contentHash",
      "contentBytes",
      "requiresConfirmation",
      "content",
      "previousSourceContent",
      "previousTargetContent",
      "status",
    ]),
    label,
  );
  const {
    content: _content,
    previousSourceContent: _previousSourceContent,
    previousTargetContent: _previousTargetContent,
    status: _status,
    ...plannedValue
  } = value;
  const planned = parsePlannedOperation(plannedValue, index);
  const statusValues = new Set<WorkflowFinalizationOperationStatus>([
    "pending",
    "staged",
    "target-quarantined",
    "source-quarantined",
    "target-published",
    "verified",
    "applying",
    "committed",
    "rolled-back",
  ]);
  if (
    typeof value.status !== "string" ||
    !statusValues.has(value.status as WorkflowFinalizationOperationStatus)
  ) {
    throw new Error(`${label}.status is invalid`);
  }
  const content =
    value.content === null
      ? null
      : boundedContent(value.content, `${label}.content`);
  const previousSourceContent =
    value.previousSourceContent === null
      ? null
      : boundedContent(
          value.previousSourceContent,
          `${label}.previousSourceContent`,
        );
  const previousTargetContent =
    value.previousTargetContent === null
      ? null
      : boundedContent(
          value.previousTargetContent,
          `${label}.previousTargetContent`,
        );
  const expectedContentIdentity =
    content === null ? materialIdentity(null) : materialIdentity(content);
  if (
    (planned.kind === "write" || planned.kind === "move") &&
    (content === null ||
      !sameIdentity(expectedContentIdentity, {
        exists: true,
        bytes: planned.contentBytes,
        sha256: planned.contentHash,
      }))
  ) {
    throw new Error(`${label}.content identity is invalid`);
  }
  if (planned.kind === "remove" && content !== null) {
    throw new Error(`${label}.content is invalid for remove`);
  }
  if (
    !sameIdentity(
      materialIdentity(previousTargetContent),
      planned.precondition.target,
    ) ||
    !sameIdentity(
      materialIdentity(previousSourceContent),
      planned.precondition.source ?? materialIdentity(null),
    )
  ) {
    throw new Error(
      `${label} previous material does not match its precondition`,
    );
  }
  return {
    ...planned,
    content,
    previousSourceContent,
    previousTargetContent,
    status: value.status as WorkflowFinalizationOperationStatus,
  };
}

export function parseWorkflowFinalizationTransaction(
  value: unknown,
): WorkflowFinalizationTransaction {
  const label = "Workflow finalization transaction";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "kind",
      "status",
      "transactionId",
      "runId",
      "revision",
      "resultingRevision",
      "sourceActionId",
      "execution",
      "plan",
      "operations",
      "confirmation",
      "events",
      "cleanup",
      "recovery",
      "receipt",
      "createdAt",
      "updatedAt",
    ]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_FINALIZATION_SCHEMA_VERSION ||
    value.kind !== "workflow-finalization-transaction"
  ) {
    throw new Error(`${label} schema identity is invalid`);
  }
  const statuses = new Set<WorkflowFinalizationTransactionStatus>([
    "prepared",
    "applying",
    "committed",
    "rolling-back",
    "rolled-back",
  ]);
  if (
    typeof value.status !== "string" ||
    !statuses.has(value.status as WorkflowFinalizationTransactionStatus)
  ) {
    throw new Error(`${label}.status is invalid`);
  }
  if (
    !Array.isArray(value.operations) ||
    value.operations.length === 0 ||
    value.operations.length > WORKFLOW_FINALIZATION_MAX_OPERATIONS
  ) {
    throw new Error(`${label}.operations are outside their bound`);
  }
  if (
    !Array.isArray(value.events) ||
    value.events.length === 0 ||
    value.events.length > WORKFLOW_FINALIZATION_MAX_EVENTS
  ) {
    throw new Error(`${label}.events are outside their bound`);
  }
  const plan = parseWorkflowFinalizationPreview(value.plan);
  const operations = value.operations.map((entry, index) =>
    parseTransactionOperation(entry, index),
  );
  if (
    new Set(operations.map((operation) => operation.id)).size !==
    operations.length
  ) {
    throw new Error(`${label}.operations must have unique ids`);
  }
  if (
    JSON.stringify(
      stableValue(
        operations.map(
          ({
            content,
            previousSourceContent,
            previousTargetContent,
            status,
            ...operation
          }) => operation,
        ),
      ),
    ) !== JSON.stringify(stableValue(plan.operations))
  ) {
    throw new Error(`${label}.operations do not match its plan`);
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
  const receipt =
    value.receipt === undefined
      ? undefined
      : parseFinalizationReceipt(value.receipt);
  const legacyCleanupEntries = cleanupEntriesForOperations(operations);
  const cleanup =
    value.cleanup === undefined
      ? legacyCleanupEntries.length > 0
        ? { status: "pending" as const, entries: legacyCleanupEntries }
        : { status: "completed" as const, entries: [] }
      : parseCleanup(value.cleanup, `${label}.cleanup`);
  if (value.cleanup !== undefined) {
    validateCleanupEntries(
      cleanupEntriesForOperations(operations),
      cleanup,
      label,
    );
  }
  if (value.status === "committed" && !receipt) {
    throw new Error(`${label} committed state is missing its receipt`);
  }
  if (value.status === "rolled-back" && !receipt) {
    throw new Error(`${label} rolled-back transaction is missing its receipt`);
  }
  if (
    receipt &&
    (receipt.transactionId !== value.transactionId ||
      receipt.planHash !== plan.planHash ||
      (value.status === "rolled-back" &&
        receipt.recovery.status !== "rolled-back"))
  ) {
    throw new Error(`${label} receipt identity does not match the transaction`);
  }
  const transaction: WorkflowFinalizationTransaction = {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-transaction",
    status: value.status as WorkflowFinalizationTransactionStatus,
    transactionId: safeId(value.transactionId, `${label}.transactionId`),
    runId: boundedText(value.runId, `${label}.runId`),
    revision: nonNegativeInteger(value.revision, `${label}.revision`),
    resultingRevision: nonNegativeInteger(
      value.resultingRevision,
      `${label}.resultingRevision`,
    ),
    sourceActionId: safeId(value.sourceActionId, `${label}.sourceActionId`),
    execution: parseExecutionIdentity(value.execution),
    plan,
    operations,
    confirmation:
      value.confirmation === null
        ? (() => {
            throw new Error(`${label}.confirmation is required`);
          })()
        : parseConfirmationRecord(value.confirmation, `${label}.confirmation`),
    events,
    cleanup,
    recovery: {
      status: value.recovery.status,
      crashBoundaries: value.recovery.crashBoundaries.map((entry) =>
        boundedText(entry, `${label}.recovery.crashBoundaries`),
      ),
    },
    ...(receipt ? { receipt } : {}),
    createdAt: parseTimestamp(value.createdAt, `${label}.createdAt`),
    updatedAt: parseTimestamp(value.updatedAt, `${label}.updatedAt`),
  };
  if (
    transaction.cleanup.entries.some(
      (entry) =>
        entry.status === "missing" &&
        !cleanupMissingIsExpected(transaction, entry),
    )
  ) {
    throw new Error(`${label} cleanup missing identity is ambiguous`);
  }
  const reviewerPolicy = normalizeConfirmation(plan.confirmation).reviewer;
  const reviewerSubjects = reviewerPolicy?.subjects ?? [];
  const reviewerAuthorities = reviewerPolicy?.authorities ?? [];
  if (
    transaction.status === "committed" &&
    transaction.operations.some((operation) => operation.status !== "committed")
  ) {
    throw new Error(`${label} committed transaction has incomplete operations`);
  }
  if (
    transaction.status === "rolled-back" &&
    transaction.operations.some(
      (operation) => operation.status !== "rolled-back",
    )
  ) {
    throw new Error(
      `${label} rolled-back transaction has incomplete operations`,
    );
  }
  if (
    transaction.cleanup.status === "completed" &&
    transaction.cleanup.entries.some((entry) => entry.status === "pending")
  ) {
    throw new Error(`${label} completed cleanup has pending entries`);
  }
  if (
    (reviewerSubjects.length > 0 &&
      !reviewerSubjects.includes(transaction.confirmation.reviewer.subject)) ||
    reviewerAuthorities.some(
      (authority) =>
        !transaction.confirmation.reviewer.authorities.includes(authority),
    )
  ) {
    throw new Error(`${label} confirmation reviewer is unauthorized`);
  }
  if (
    transaction.runId !== plan.runId ||
    transaction.revision !== plan.revision ||
    transaction.transactionId !== plan.transactionId ||
    transaction.plan.actionId !== plan.actionId ||
    transaction.sourceActionId !== plan.actionId ||
    transaction.resultingRevision !== transaction.confirmation.revision + 1 ||
    transaction.sourceActionId.length === 0 ||
    JSON.stringify(stableValue(transaction.execution)) !==
      JSON.stringify(stableValue(plan.execution))
  ) {
    throw new Error(`${label} identity does not match its plan`);
  }
  if (plan.requiresConfirmation !== (transaction.confirmation !== null)) {
    throw new Error(`${label} confirmation policy does not match its plan`);
  }
  if (
    transaction.confirmation &&
    (transaction.confirmation.planHash !== plan.planHash ||
      transaction.confirmation.sourceActionId !== transaction.sourceActionId ||
      transaction.confirmation.revision !== plan.revision + 1)
  ) {
    throw new Error(`${label} confirmation identity is invalid`);
  }
  if (
    receipt &&
    (receipt.runId !== transaction.runId ||
      receipt.revision !== transaction.revision ||
      receipt.resultingRevision !== transaction.resultingRevision ||
      !sameStableValue(receipt.execution, transaction.execution) ||
      !sameStableValue(receipt.confirmation, transaction.confirmation) ||
      (transaction.status === "committed" &&
        receipt.recovery.status === "rolled-back") ||
      (transaction.status === "rolled-back" &&
        receipt.recovery.status !== "rolled-back"))
  ) {
    throw new Error(`${label} receipt identity is invalid`);
  }
  if (
    receipt &&
    transaction.cleanup.status === "completed" &&
    !sameStableValue(receipt.cleanup, transaction.cleanup)
  ) {
    throw new Error(`${label} receipt cleanup does not match transaction`);
  }
  if (receipt && value.cleanup !== undefined) {
    const expectedOperations = transaction.operations.map((operation) =>
      receiptOperation(
        operation,
        receipt.recovery.status === "rolled-back" ? "rolled-back" : "committed",
      ),
    );
    if (!sameStableValue(receipt.operations, expectedOperations)) {
      throw new Error(`${label} receipt operations do not match transaction`);
    }
    if (
      transaction.cleanup.status === "completed" &&
      !sameStableValue(receipt.events, transaction.events)
    ) {
      throw new Error(`${label} receipt events do not match transaction`);
    }
  }
  return transaction;
}

export async function readWorkflowFinalizationTransaction(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
): Promise<WorkflowFinalizationTransaction | null> {
  const raw = await readOptionalEngineRunText(
    runRoot,
    WORKFLOW_FINALIZATION_TRANSACTION_PATH,
    transactionMaxBytes(profile),
    "Workflow finalization transaction",
  );
  if (raw === null) return null;
  try {
    const transaction = parseWorkflowFinalizationTransaction(
      JSON.parse(raw) as unknown,
    );
    if (Buffer.byteLength(raw, "utf8") > transactionMaxBytes(profile)) {
      throw new Error(
        "Workflow finalization transaction exceeds its configured bound",
      );
    }
    if (
      Buffer.byteLength(JSON.stringify(stableValue(transaction.plan)), "utf8") >
      profileBound(profile, "finalizationPlanBytes")
    ) {
      throw new Error(
        "Workflow finalization plan exceeds its configured bound",
      );
    }
    if (
      transaction.operations.length >
      profileBound(profile, "finalizationOperationCount")
    ) {
      throw new Error(
        "Workflow finalization transaction operation count exceeds its configured bound",
      );
    }
    if (
      transaction.events.length >
      profileBound(profile, "finalizationEventCount")
    ) {
      throw new Error(
        "Workflow finalization transaction event count exceeds its configured bound",
      );
    }
    return transaction;
  } catch (error) {
    throw new Error("Workflow finalization transaction is malformed", {
      cause: error,
    });
  }
}

async function createTransactionOperations(
  request: WorkflowFinalizationApplyRequest,
): Promise<WorkflowFinalizationTransactionOperation[]> {
  const definition = normalizeWorkflowFinalizationDefinition(
    request.definition,
  );
  const declarations = new Map(
    definition.operations.map((operation) => [operation.id, operation]),
  );
  const result: WorkflowFinalizationTransactionOperation[] = [];
  for (const planned of request.plan.operations) {
    const declaration = declarations.get(planned.id);
    if (
      !declaration ||
      declaration.kind !== planned.kind ||
      declaration.root !== planned.rootId ||
      joinRelative(
        definition.roots.find((root) => root.id === declaration.root)!.path,
        declaration.target,
      ) !== planned.target ||
      (declaration.kind === "move" &&
        joinRelative(
          definition.roots.find((root) => root.id === declaration.root)!.path,
          declaration.source,
        ) !== planned.source)
    ) {
      throw new WorkflowFinalizationConflictError([planned.id]);
    }
    const material = await operationMaterial(
      request.baseRoot,
      planned,
      contentMaxBytes(request.profile),
    );
    if (!operationMatches(material, planned.precondition)) {
      throw new WorkflowFinalizationConflictError([
        planned.target,
        ...(planned.source ? [planned.source] : []),
      ]);
    }
    const content = transactionOperationContent(declaration, material);
    if (
      content !== null &&
      !sameIdentity(materialIdentity(content), {
        exists: true,
        bytes: planned.contentBytes,
        sha256: planned.contentHash,
      })
    ) {
      throw new WorkflowFinalizationConflictError([planned.target]);
    }
    result.push({
      ...structuredClone(planned),
      content,
      previousSourceContent: material.source?.content ?? null,
      previousTargetContent: material.target.content,
      status: "pending",
    });
  }
  return result;
}

function transactionMatchesRequest(
  transaction: WorkflowFinalizationTransaction,
  request: WorkflowFinalizationApplyRequest,
): boolean {
  return (
    transaction.transactionId === request.plan.transactionId &&
    transaction.runId === request.plan.runId &&
    transaction.revision === request.plan.revision &&
    transaction.resultingRevision === request.resultingRevision &&
    transaction.sourceActionId === request.sourceActionId &&
    transaction.plan.planHash === request.plan.planHash &&
    sameStableValue(transaction.execution, request.execution) &&
    sameStableValue(transaction.confirmation, request.confirmation)
  );
}

function cleanupEntriesForOperations(
  operations: readonly WorkflowFinalizationTransactionOperation[],
): WorkflowFinalizationCleanupEntry[] {
  const entries: WorkflowFinalizationCleanupEntry[] = [];
  for (const operation of operations) {
    for (const role of ["staged", "backup", "quarantine"] as const) {
      const relative = storagePath(operation, role);
      const content = storageContentExpected(operation, role);
      if (!relative || content === null) continue;
      entries.push({
        operationId: operation.id,
        role,
        path: relative,
        expected: materialIdentity(content),
        status: "pending",
      });
    }
  }
  return entries;
}

function newTransaction(
  request: WorkflowFinalizationApplyRequest,
  operations: WorkflowFinalizationTransactionOperation[],
): WorkflowFinalizationTransaction {
  const timestamp = new Date().toISOString();
  return {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-transaction",
    status: "prepared",
    transactionId: request.plan.transactionId,
    runId: request.plan.runId,
    revision: request.plan.revision,
    resultingRevision: request.resultingRevision,
    sourceActionId: request.sourceActionId,
    execution: structuredClone(request.execution),
    plan: structuredClone(request.plan),
    operations,
    confirmation: structuredClone(request.confirmation),
    events: [],
    cleanup: {
      status: "pending",
      entries: cleanupEntriesForOperations(operations),
    },
    recovery: { status: "none", crashBoundaries: [] },
    createdAt: timestamp,
    updatedAt: timestamp,
  };
}

export async function completeFinalizationCleanup(
  runRoot: string,
  baseRoot: string,
  profile: WorkflowDurabilityProfile,
  transaction: WorkflowFinalizationTransaction,
): Promise<WorkflowFinalizationReceipt> {
  if (
    transaction.cleanup.status === "completed" &&
    transaction.receipt?.cleanup.status === "completed"
  ) {
    for (const entry of transaction.cleanup.entries) {
      const current = await readMaterial(
        baseRoot,
        entry.path,
        contentMaxBytes(profile),
      );
      if (current.identity.exists) {
        throw new WorkflowFinalizationConflictError([entry.path]);
      }
    }
    return transaction.receipt;
  }
  if (
    !hasTransactionEvent(transaction, "cleanup-started", null, "before-cleanup")
  ) {
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "cleanup-started",
      { phase: "before-cleanup" },
      null,
    );
  }
  for (const entry of transaction.cleanup.entries) {
    if (entry.status !== "pending") continue;
    const operation = transaction.operations.find(
      (candidate) => candidate.id === entry.operationId,
    );
    if (!operation) {
      throw new WorkflowFinalizationConflictError([entry.path]);
    }
    const beforeCleanup = {
      phase: "cleanup-item" as const,
      operationId: entry.operationId,
      path: entry.path,
    };
    if (
      !hasTransactionPathEvent(
        transaction,
        "cleanup-item",
        entry.operationId,
        "cleanup-item",
        entry.path,
      )
    ) {
      await appendTransactionEvent(
        runRoot,
        profile,
        transaction,
        "cleanup-item",
        beforeCleanup,
        entry.operationId,
      );
    }
    let current: {
      identity: WorkflowFinalizationMaterialIdentity;
      content: string | null;
    };
    try {
      current = await readMaterial(
        baseRoot,
        entry.path,
        contentMaxBytes(profile),
      );
    } catch (error) {
      throw error;
    }
    if (!current.identity.exists) {
      if (!cleanupMissingIsExpected(transaction, entry)) {
        throw new WorkflowFinalizationConflictError([entry.path]);
      }
      entry.status = "missing";
    } else {
      if (!sameIdentity(current.identity, entry.expected)) {
        throw new WorkflowFinalizationConflictError([entry.path]);
      }
      await removeBaseFile(baseRoot, entry.path, async () => {
        const latest = await readMaterial(
          baseRoot,
          entry.path,
          contentMaxBytes(profile),
        );
        if (!sameIdentity(latest.identity, entry.expected)) {
          throw new WorkflowFinalizationConflictError([entry.path]);
        }
      });
      const verified = await readMaterial(
        baseRoot,
        entry.path,
        contentMaxBytes(profile),
      );
      if (verified.identity.exists) {
        throw new WorkflowFinalizationConflictError([entry.path]);
      }
      entry.status = "cleaned";
    }
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "cleanup-item",
      { phase: "cleaned", operationId: entry.operationId, path: entry.path },
      entry.operationId,
    );
  }
  for (const entry of transaction.cleanup.entries) {
    let current: {
      identity: WorkflowFinalizationMaterialIdentity;
      content: string | null;
    };
    try {
      current = await readMaterial(
        baseRoot,
        entry.path,
        contentMaxBytes(profile),
      );
    } catch (error) {
      throw error;
    }
    if (current.identity.exists) {
      throw new WorkflowFinalizationConflictError([entry.path]);
    }
  }
  if (!hasTransactionEvent(transaction, "cleanup-completed", null, "cleaned")) {
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "cleanup-completed",
      { phase: "cleaned" },
      null,
    );
  }
  transaction.cleanup.status = "completed";
  if (!hasTransactionEvent(transaction, "receipt-written", null, "cleaned")) {
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "receipt-written",
      { phase: "cleaned" },
      null,
    );
  }
  const receipt = buildFinalizationReceipt(
    transaction,
    transaction.status === "rolled-back" ? "rolled-back" : "committed",
  );
  await publishReceipt(runRoot, profile, receipt);
  transaction.receipt = receipt;
  await writeTransaction(runRoot, profile, transaction);
  return receipt;
}

async function createOperationMaterials(
  request: WorkflowFinalizationApplyRequest,
): Promise<WorkflowFinalizationTransactionOperation[]> {
  const operations = await createTransactionOperations(request);
  if (
    operations.length >
    profileBound(request.profile, "finalizationOperationCount")
  ) {
    throw new Error(
      "Workflow finalization operation count exceeds its configured bound",
    );
  }
  return operations;
}

export async function applyTransaction(
  runRoot: string,
  baseRoot: string,
  profile: WorkflowDurabilityProfile,
  transaction: WorkflowFinalizationTransaction,
  recovery: boolean,
): Promise<void> {
  if (transaction.status === "prepared") {
    transaction.status = "applying";
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "applying",
      { phase: "applying" },
      null,
    );
  }
  for (const operation of transaction.operations) {
    await applyTransactionOperation(
      runRoot,
      baseRoot,
      profile,
      transaction,
      operation,
      recovery,
    );
  }
}

export async function commitTransaction(
  runRoot: string,
  baseRoot: string,
  profile: WorkflowDurabilityProfile,
  transaction: WorkflowFinalizationTransaction,
): Promise<WorkflowFinalizationReceipt> {
  if (transaction.status === "rolled-back") {
    if (!transaction.receipt) {
      throw new Error("Workflow finalization rollback receipt is missing");
    }
    return transaction.receipt;
  }
  if (transaction.status !== "committed") {
    const current = await Promise.all(
      transaction.operations.map((operation) =>
        currentOperation(baseRoot, operation, profile),
      ),
    );
    if (
      current.some(
        (material, index) =>
          !operationMatches(
            material,
            transaction.operations[index].expectedPostState,
          ),
      )
    ) {
      throw new WorkflowFinalizationConflictError(
        transaction.operations.flatMap((operation) => [
          operation.target,
          ...(operation.source ? [operation.source] : []),
        ]),
      );
    }
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "committing",
      { phase: "committing" },
      null,
    );
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "committing",
      { phase: "before-receipt" },
      null,
    );
    const receipt =
      transaction.recovery.status === "recovered"
        ? buildFinalizationReceipt(transaction, "committed")
        : (transaction.receipt ??
          buildFinalizationReceipt(transaction, "committed"));
    await publishReceipt(runRoot, profile, receipt);
    transaction.receipt = receipt;
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "receipt-written",
      { phase: "receipt-written" },
      null,
    );
    transaction.status = "committed";
    await appendTransactionEvent(
      runRoot,
      profile,
      transaction,
      "committed",
      { phase: "committed" },
      null,
    );
  }
  if (!transaction.receipt) {
    throw new Error(
      "Workflow finalization committed transaction has no receipt",
    );
  }
  return transaction.receipt;
}

function validateApplyRequest(
  request: WorkflowFinalizationApplyRequest,
): WorkflowFinalizationPreview {
  const plan = parseWorkflowFinalizationPreview(request.plan);
  if (request.sourceActionId.length === 0) {
    throw new WorkflowFinalizationConflictError(["sourceActionId"]);
  }
  if (!sameStableValue(plan.execution, request.execution)) {
    throw new WorkflowFinalizationConflictError(["execution"]);
  }
  if (plan.actionId !== request.sourceActionId) {
    throw new WorkflowFinalizationConflictError(["actionId"]);
  }
  if (!plan.requiresConfirmation || !request.confirmation) {
    throw new WorkflowFinalizationConflictError(["confirmation"]);
  }
  const expectedResultingRevision = request.confirmation.revision + 1;
  if (request.resultingRevision !== expectedResultingRevision) {
    throw new WorkflowFinalizationConflictError(["resultingRevision"]);
  }
  if (
    request.confirmation.planHash !== plan.planHash ||
    request.confirmation.revision !== plan.revision + 1 ||
    request.confirmation.sourceActionId !== request.sourceActionId
  ) {
    throw new WorkflowFinalizationConflictError(["confirmation"]);
  }
  return plan;
}

export async function applyWorkflowFinalization(
  request: WorkflowFinalizationApplyRequest,
): Promise<WorkflowFinalizationApplyResult> {
  const plan = validateApplyRequest(request);
  const normalizedDefinition = normalizeWorkflowFinalizationDefinition(
    request.definition,
  );
  validateWorkflowFinalizationPlanDeclaration(plan, normalizedDefinition);
  const existing = await readWorkflowFinalizationTransaction(
    request.runRoot,
    request.profile,
  );
  if (existing) {
    if (!transactionMatchesRequest(existing, { ...request, plan })) {
      throw new WorkflowFinalizationTransactionPendingError(existing);
    }
    if (existing.status === "committed") {
      if (!existing.receipt)
        throw new Error("Workflow finalization receipt is missing");
      const receipt = await completeFinalizationCleanup(
        request.runRoot,
        request.baseRoot,
        request.profile,
        existing,
      );
      return {
        status: "committed",
        transaction: existing,
        receipt,
      };
    }
    if (existing.status === "rolled-back") {
      if (!existing.receipt)
        throw new Error("Workflow finalization rollback receipt is missing");
      const receipt = await completeFinalizationCleanup(
        request.runRoot,
        request.baseRoot,
        request.profile,
        existing,
      );
      return {
        status: "rolled-back",
        transaction: existing,
        receipt,
      };
    }
    throw new WorkflowFinalizationTransactionPendingError(existing);
  }
  const operations = await createOperationMaterials({ ...request, plan });
  const transaction = newTransaction(
    {
      ...request,
      plan: structuredClone(plan),
      definition: normalizedDefinition,
    },
    operations,
  );
  await appendTransactionEvent(
    request.runRoot,
    request.profile,
    transaction,
    "prepared",
    { phase: "prepared" },
    null,
  );
  await applyTransaction(
    request.runRoot,
    request.baseRoot,
    request.profile,
    transaction,
    false,
  );
  await commitTransaction(
    request.runRoot,
    request.baseRoot,
    request.profile,
    transaction,
  );
  const receipt = await completeFinalizationCleanup(
    request.runRoot,
    request.baseRoot,
    request.profile,
    transaction,
  );
  return { status: "committed", transaction, receipt };
}

function cleanupMissingIsExpected(
  transaction: WorkflowFinalizationTransaction,
  entry: WorkflowFinalizationCleanupEntry,
): boolean {
  return cleanupMissingIsExpectedFor(
    transaction.operations,
    transaction.events,
    entry,
  );
}

export async function clearWorkflowFinalizationTransaction(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  baseRoot?: string,
): Promise<boolean> {
  const transaction = await readWorkflowFinalizationTransaction(
    runRoot,
    profile,
  );
  if (!transaction) return false;
  if (
    (transaction.status !== "committed" &&
      transaction.status !== "rolled-back") ||
    !transaction.receipt
  ) {
    throw new WorkflowFinalizationTransactionPendingError(transaction);
  }
  const receipt = transaction.receipt;
  if (baseRoot) {
    await completeFinalizationCleanup(runRoot, baseRoot, profile, transaction);
  }
  if (
    transaction.cleanup.status !== "completed" ||
    transaction.receipt.cleanup.status !== "completed"
  ) {
    throw new WorkflowFinalizationTransactionPendingError(transaction);
  }
  const removed = await removeEngineRunFile(
    runRoot,
    WORKFLOW_FINALIZATION_TRANSACTION_PATH,
    "Workflow finalization transaction",
    {
      beforeRemove: async () => {
        const current = await readWorkflowFinalizationTransaction(
          runRoot,
          profile,
        );
        if (
          !current ||
          current.transactionId !== transaction.transactionId ||
          current.status !== transaction.status ||
          !current.receipt ||
          current.receipt.receiptHash !== receipt.receiptHash
        ) {
          throw new WorkflowFinalizationConflictError([
            WORKFLOW_FINALIZATION_TRANSACTION_PATH,
          ]);
        }
      },
    },
  );
  if (removed) await invokeFault({ phase: "cleared" });
  return removed;
}
