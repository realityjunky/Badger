import type {
  WorkflowDurabilityProfile,
  WorkflowFinalizationConfirmationPolicy,
  WorkflowFinalizationDefinition,
  WorkflowFinalizationCleanup,
  WorkflowFinalizationCleanupEntry,
  WorkflowFinalizationMaterialIdentity,
  WorkflowFinalizationOperation,
  WorkflowFinalizationPlannedOperation,
  WorkflowFinalizationPendingConfirmation,
  WorkflowFinalizationConfirmationRecord,
  WorkflowFinalizationOperationReceipt,
  WorkflowFinalizationReceiptReference,
  WorkflowFinalizationRoot,
  WorkflowFinalizationState,
} from "../../types.js";
import { sha256 } from "../../util.js";

import {
  isProtectedRuntimePath,
  materialIdentity,
  normalizePath,
  sameIdentity,
} from "./shared.js";
import type { WorkflowFinalizationEventType } from "./shared.js";
import type { WorkflowFinalizationTransactionEvent } from "./transaction.js";

export { WORKFLOW_FINALIZATION_TRANSACTION_PATH } from "./shared.js";

export const WORKFLOW_FINALIZATION_SCHEMA_VERSION = 1 as const;

export const WORKFLOW_FINALIZATION_RECEIPT_DIRECTORY =
  ".badger/finalization/receipts";

export const WORKFLOW_FINALIZATION_MAX_OPERATIONS = 256;

export const WORKFLOW_FINALIZATION_MAX_EVENTS = 1_024;

export const WORKFLOW_FINALIZATION_MAX_TEXT_BYTES = 64 * 1024;

export function hashWorkflowFinalizationRationale(
  rationale: string | null | undefined,
): string | null {
  return rationale == null ? null : sha256(rationale.trim());
}

export const HASH_PATTERN = /^[a-f0-9]{64}$/u;

const SAFE_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/u;

const MAX_IDENTIFIER_LENGTH = 256;

export type WorkflowFinalizationBoundaryPhase =
  | "prepared"
  | "applying"
  | "before-staging"
  | "staged"
  | "before-operation"
  | "after-operation"
  | "before-target-removal"
  | "target-removed"
  | "before-quarantine"
  | "quarantined"
  | "before-source-removal"
  | "source-removed"
  | "before-target-publication"
  | "target-published"
  | "operation-verified"
  | "committing"
  | "committed"
  | "before-receipt"
  | "receipt-written"
  | "rolling-back"
  | "before-rollback-operation"
  | "rollback-verified"
  | "before-cleanup"
  | "cleanup-item"
  | "cleaned"
  | "rolled-back"
  | "cleared";

export const WORKFLOW_FINALIZATION_BOUNDARY_PHASES: readonly WorkflowFinalizationBoundaryPhase[] =
  [
    "prepared",
    "applying",
    "before-staging",
    "staged",
    "before-operation",
    "after-operation",
    "before-target-removal",
    "target-removed",
    "before-quarantine",
    "quarantined",
    "before-source-removal",
    "source-removed",
    "before-target-publication",
    "target-published",
    "operation-verified",
    "committing",
    "committed",
    "before-receipt",
    "receipt-written",
    "rolling-back",
    "before-rollback-operation",
    "rollback-verified",
    "before-cleanup",
    "cleanup-item",
    "cleaned",
    "rolled-back",
    "cleared",
  ];

export interface WorkflowFinalizationBoundary {
  phase: WorkflowFinalizationBoundaryPhase;
  operationId?: string;
  path?: string;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function assertKnownFields(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
  label: string,
): void {
  const unknown = Object.keys(value).find((key) => !keys.has(key));
  if (unknown) throw new Error(`${label} has unknown field: ${unknown}`);
}

export function boundedText(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_IDENTIFIER_LENGTH ||
    /[\u0000\r\n]/u.test(value)
  ) {
    throw new Error(`${label} must be a bounded non-empty string`);
  }
  return value;
}

export function boundedContent(value: unknown, label: string): string {
  if (
    typeof value !== "string" ||
    Buffer.byteLength(value, "utf8") > WORKFLOW_FINALIZATION_MAX_TEXT_BYTES
  ) {
    throw new Error(`${label} exceeds its byte bound`);
  }
  return value;
}

export function safeId(value: unknown, label: string): string {
  const result = boundedText(value, label);
  if (!SAFE_ID_PATTERN.test(result)) {
    throw new Error(`${label} contains unsafe characters`);
  }
  return result;
}

export function boundedHash(value: unknown, label: string): string {
  const result = boundedText(value, label);
  if (!HASH_PATTERN.test(result))
    throw new Error(`${label} must be a SHA-256 hash`);
  return result;
}

export function nullableHash(value: unknown, label: string): string | null {
  if (value === null) return null;
  return boundedHash(value, label);
}

export function nonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return value;
}

export function parseFinalizationRoot(
  value: unknown,
  index: number,
): WorkflowFinalizationRoot {
  const label = `Workflow finalization root ${index}`;
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, new Set(["id", "path"]), label);
  const root = {
    id: safeId(value.id, `${label} id`),
    path: normalizePath(value.path, `${label} path`, true),
  };
  if (isProtectedRuntimePath(root.path)) {
    throw new Error(`${label} cannot target the protected runtime directory`);
  }
  return root;
}

function normalizeStringList(value: unknown, label: string): string[] {
  if (!Array.isArray(value) || value.length > 64) {
    throw new Error(`${label} must be a bounded array`);
  }
  const values = value.map((item) => boundedText(item, label));
  if (new Set(values).size !== values.length) {
    throw new Error(`${label} must not contain duplicates`);
  }
  return [...values].sort((left, right) => left.localeCompare(right));
}

function normalizeReviewer(value: unknown): {
  subjects: string[];
  authorities: string[];
} {
  if (value === undefined) return { subjects: [], authorities: [] };
  if (!isRecord(value))
    throw new Error("Finalization reviewer must be an object");
  assertKnownFields(
    value,
    new Set(["subjects", "authorities"]),
    "Finalization reviewer",
  );
  return {
    subjects: normalizeStringList(
      value.subjects ?? [],
      "Finalization reviewer subjects",
    ),
    authorities: normalizeStringList(
      value.authorities ?? [],
      "Finalization reviewer authorities",
    ),
  };
}

export function normalizeConfirmation(
  value: unknown,
): WorkflowFinalizationConfirmationPolicy {
  if (value === undefined) {
    return {
      required: true,
      reviewer: { subjects: [], authorities: [] },
      rationale: { required: false },
    };
  }
  if (!isRecord(value)) {
    throw new Error("Finalization confirmation must be an object");
  }
  assertKnownFields(
    value,
    new Set(["required", "reviewer", "rationale"]),
    "Finalization confirmation",
  );
  if (value.required !== undefined && typeof value.required !== "boolean") {
    throw new Error("Finalization confirmation required must be boolean");
  }
  if (value.required === false) {
    throw new Error(
      "Finalization confirmation is required for every local write effect",
    );
  }
  let rationale = { required: false };
  if (value.rationale !== undefined) {
    if (!isRecord(value.rationale)) {
      throw new Error("Finalization confirmation rationale must be an object");
    }
    assertKnownFields(
      value.rationale,
      new Set(["required"]),
      "Finalization confirmation rationale",
    );
    if (typeof value.rationale.required !== "boolean") {
      throw new Error(
        "Finalization confirmation rationale required must be boolean",
      );
    }
    rationale = { required: value.rationale.required };
  }
  return {
    required: true,
    reviewer: normalizeReviewer(value.reviewer),
    rationale,
  };
}

function normalizeOperation(
  value: unknown,
  index: number,
  roots: ReadonlySet<string>,
): WorkflowFinalizationOperation {
  const label = `Finalization operation ${index}`;
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  if (typeof value.kind !== "string")
    throw new Error(`${label} kind is required`);
  const kind = value.kind;
  if (kind === "write") {
    assertKnownFields(
      value,
      new Set([
        "id",
        "kind",
        "root",
        "target",
        "content",
        "requiresConfirmation",
      ]),
      label,
    );
    if (
      value.requiresConfirmation !== undefined &&
      typeof value.requiresConfirmation !== "boolean"
    ) {
      throw new Error(`${label} requiresConfirmation must be boolean`);
    }
    const operation = {
      id: safeId(value.id, `${label} id`),
      kind: "write" as const,
      root: safeId(value.root, `${label} root`),
      target: normalizePath(value.target, `${label} target`),
      content: boundedContent(value.content, `${label} content`),
      ...(value.requiresConfirmation === undefined
        ? {}
        : { requiresConfirmation: value.requiresConfirmation }),
    };
    if (!roots.has(operation.root))
      throw new Error(`${label} root is not declared`);
    return operation;
  }
  if (kind === "remove") {
    assertKnownFields(
      value,
      new Set(["id", "kind", "root", "target", "requiresConfirmation"]),
      label,
    );
    if (
      value.requiresConfirmation !== undefined &&
      typeof value.requiresConfirmation !== "boolean"
    ) {
      throw new Error(`${label} requiresConfirmation must be boolean`);
    }
    const operation = {
      id: safeId(value.id, `${label} id`),
      kind: "remove" as const,
      root: safeId(value.root, `${label} root`),
      target: normalizePath(value.target, `${label} target`),
      ...(value.requiresConfirmation === undefined
        ? {}
        : { requiresConfirmation: value.requiresConfirmation }),
    };
    if (!roots.has(operation.root))
      throw new Error(`${label} root is not declared`);
    return operation;
  }
  if (kind === "move") {
    assertKnownFields(
      value,
      new Set([
        "id",
        "kind",
        "root",
        "source",
        "target",
        "requiresConfirmation",
      ]),
      label,
    );
    if (
      value.requiresConfirmation !== undefined &&
      typeof value.requiresConfirmation !== "boolean"
    ) {
      throw new Error(`${label} requiresConfirmation must be boolean`);
    }
    const operation = {
      id: safeId(value.id, `${label} id`),
      kind: "move" as const,
      root: safeId(value.root, `${label} root`),
      source: normalizePath(value.source, `${label} source`),
      target: normalizePath(value.target, `${label} target`),
      ...(value.requiresConfirmation === undefined
        ? {}
        : { requiresConfirmation: value.requiresConfirmation }),
    };
    if (!roots.has(operation.root))
      throw new Error(`${label} root is not declared`);
    if (operation.source === operation.target) {
      throw new Error(`${label} source and target must differ`);
    }
    return operation;
  }
  throw new Error(`${label} kind is not registered: ${kind}`);
}

export function normalizeWorkflowFinalizationDefinition(
  value: WorkflowFinalizationDefinition,
): WorkflowFinalizationDefinition {
  if (!isRecord(value))
    throw new Error("Workflow finalization must be an object");
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "roots",
      "operations",
      "confirmation",
      "requiredVerificationReceiptIds",
      "requireContentSnapshot",
    ]),
    "Workflow finalization",
  );
  if (value.schemaVersion !== WORKFLOW_FINALIZATION_SCHEMA_VERSION) {
    throw new Error("Workflow finalization schema version is unsupported");
  }
  if (
    !Array.isArray(value.roots) ||
    value.roots.length === 0 ||
    value.roots.length > 256
  ) {
    throw new Error("Workflow finalization roots are outside their bound");
  }
  const roots = value.roots.map((entry, index) => {
    return parseFinalizationRoot(entry, index);
  });
  if (new Set(roots.map((root) => root.id)).size !== roots.length) {
    throw new Error("Workflow finalization root ids must be unique");
  }
  const rootIds = new Set(roots.map((root) => root.id));
  if (
    roots.some((left, leftIndex) =>
      roots.some(
        (right, rightIndex) =>
          leftIndex !== rightIndex &&
          (left.path === right.path ||
            (left.path.length === 0 && right.path.length > 0) ||
            (right.path.length === 0 && left.path.length > 0) ||
            (left.path.length > 0 && right.path.startsWith(`${left.path}/`)) ||
            (right.path.length > 0 && left.path.startsWith(`${right.path}/`))),
      ),
    )
  ) {
    throw new Error("Workflow finalization roots must not overlap");
  }
  if (
    !Array.isArray(value.operations) ||
    value.operations.length === 0 ||
    value.operations.length > WORKFLOW_FINALIZATION_MAX_OPERATIONS
  ) {
    throw new Error("Workflow finalization operations are outside their bound");
  }
  const operations = value.operations.map((entry, index) =>
    normalizeOperation(entry, index, rootIds),
  );
  if (
    new Set(operations.map((operation) => operation.id)).size !==
    operations.length
  ) {
    throw new Error("Workflow finalization operation ids must be unique");
  }
  const paths = operations.flatMap((operation) => {
    const root = roots.find((candidate) => candidate.id === operation.root)!;
    return [
      `${root.path}${root.path ? "/" : ""}${operation.target}`,
      ...(operation.kind === "move"
        ? [`${root.path}${root.path ? "/" : ""}${operation.source}`]
        : []),
    ];
  });
  if (paths.some(isProtectedRuntimePath)) {
    throw new Error(
      "Workflow finalization cannot target the protected runtime directory",
    );
  }
  if (
    paths.some((value, index) =>
      paths.some(
        (candidate, candidateIndex) =>
          index !== candidateIndex &&
          (value === candidate ||
            value.startsWith(`${candidate}/`) ||
            candidate.startsWith(`${value}/`)),
      ),
    )
  ) {
    throw new Error("Workflow finalization operation paths must not overlap");
  }
  if (
    value.requiredVerificationReceiptIds !== undefined &&
    (!Array.isArray(value.requiredVerificationReceiptIds) ||
      value.requiredVerificationReceiptIds.length > 256)
  ) {
    throw new Error(
      "Workflow finalization receipt requirements are outside their bound",
    );
  }
  const requiredVerificationReceiptIds = [
    ...new Set(
      (value.requiredVerificationReceiptIds ?? []).map((entry) =>
        boundedText(entry, "Workflow finalization verification receipt id"),
      ),
    ),
  ].sort((left, right) => left.localeCompare(right));
  if (
    value.requireContentSnapshot !== undefined &&
    typeof value.requireContentSnapshot !== "boolean"
  ) {
    throw new Error(
      "Workflow finalization requireContentSnapshot must be boolean",
    );
  }
  return {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    roots,
    operations,
    confirmation: normalizeConfirmation(value.confirmation),
    ...(requiredVerificationReceiptIds.length > 0
      ? { requiredVerificationReceiptIds }
      : {}),
    ...(value.requireContentSnapshot === true
      ? { requireContentSnapshot: true }
      : {}),
  };
}

export function validateWorkflowFinalizationDefinition(
  value: WorkflowFinalizationDefinition,
): void {
  normalizeWorkflowFinalizationDefinition(value);
}

function parseReviewerPolicy(
  value: unknown,
  label: string,
): {
  subjects: string[];
  authorities: string[];
} {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, new Set(["subjects", "authorities"]), label);
  return {
    subjects: normalizeStringList(value.subjects, `${label}.subjects`),
    authorities: normalizeStringList(value.authorities, `${label}.authorities`),
  };
}

function parseRationalePolicy(
  value: unknown,
  label: string,
): { required: boolean } {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, new Set(["required"]), label);
  if (typeof value.required !== "boolean") {
    throw new Error(`${label}.required must be boolean`);
  }
  return { required: value.required };
}

export function parseWorkflowFinalizationPendingConfirmation(
  value: unknown,
): WorkflowFinalizationPendingConfirmation {
  const label = "Workflow finalization pending confirmation";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "kind",
      "decisionId",
      "actionId",
      "sourceActionId",
      "planHash",
      "revision",
      "planRevision",
      "contentSnapshotHash",
      "verificationReceiptIds",
      "reviewer",
      "rationale",
    ]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_FINALIZATION_SCHEMA_VERSION ||
    value.kind !== "workflow-finalization-confirmation"
  ) {
    throw new Error(`${label} schema identity is invalid`);
  }
  if (
    !Array.isArray(value.verificationReceiptIds) ||
    value.verificationReceiptIds.length > 256
  ) {
    throw new Error(`${label} verificationReceiptIds are invalid`);
  }
  const verificationReceiptIds = value.verificationReceiptIds.map((entry) =>
    boundedText(entry, `${label} verificationReceiptIds`),
  );
  if (new Set(verificationReceiptIds).size !== verificationReceiptIds.length) {
    throw new Error(
      `${label} verificationReceiptIds must not contain duplicates`,
    );
  }
  return {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-confirmation",
    decisionId: safeId(value.decisionId, `${label} decisionId`),
    actionId: safeId(value.actionId, `${label} actionId`),
    sourceActionId: safeId(value.sourceActionId, `${label} sourceActionId`),
    planHash: boundedHash(value.planHash, `${label} planHash`),
    revision: nonNegativeInteger(value.revision, `${label} revision`),
    planRevision: nonNegativeInteger(
      value.planRevision,
      `${label} planRevision`,
    ),
    contentSnapshotHash: nullableHash(
      value.contentSnapshotHash,
      `${label} contentSnapshotHash`,
    ),
    verificationReceiptIds: [...verificationReceiptIds].sort((left, right) =>
      left.localeCompare(right),
    ),
    reviewer: parseReviewerPolicy(value.reviewer, `${label} reviewer`),
    rationale: parseRationalePolicy(value.rationale, `${label} rationale`),
  };
}

export function parseWorkflowFinalizationReceiptReference(
  value: unknown,
): WorkflowFinalizationReceiptReference {
  const label = "Workflow finalization receipt reference";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "kind",
      "receiptId",
      "receiptHash",
      "transactionId",
      "planHash",
      "runId",
      "revision",
      "resultingRevision",
      "status",
    ]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_FINALIZATION_SCHEMA_VERSION ||
    value.kind !== "workflow-finalization-receipt-reference"
  ) {
    throw new Error(`${label} schema identity is invalid`);
  }
  if (value.status !== "committed" && value.status !== "rolled-back") {
    throw new Error(`${label} status is invalid`);
  }
  return {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-receipt-reference",
    receiptId: safeId(value.receiptId, `${label} receiptId`),
    receiptHash: boundedHash(value.receiptHash, `${label} receiptHash`),
    transactionId: safeId(value.transactionId, `${label} transactionId`),
    planHash: boundedHash(value.planHash, `${label} planHash`),
    runId: boundedText(value.runId, `${label} runId`),
    revision: nonNegativeInteger(value.revision, `${label} revision`),
    resultingRevision: nonNegativeInteger(
      value.resultingRevision,
      `${label} resultingRevision`,
    ),
    status: value.status,
  };
}

export function parseWorkflowFinalizationState(
  value: unknown,
  profile?: WorkflowDurabilityProfile,
): WorkflowFinalizationState {
  const label = "Workflow finalization state";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "status",
      "planHash",
      "revision",
      "sourceActionId",
      "planRevision",
      "pendingConfirmation",
      "confirmationActionId",
      "confirmationCount",
      "transactionId",
      "receipt",
    ]),
    label,
  );
  if (value.schemaVersion !== WORKFLOW_FINALIZATION_SCHEMA_VERSION) {
    throw new Error(`${label} schema version is unsupported`);
  }
  const statuses = new Set([
    "awaiting-confirmation",
    "applying",
    "committed",
    "rolling-back",
    "rolled-back",
    "blocked",
  ]);
  if (typeof value.status !== "string" || !statuses.has(value.status)) {
    throw new Error(`${label} status is invalid`);
  }
  const pendingConfirmation =
    value.pendingConfirmation === undefined
      ? undefined
      : parseWorkflowFinalizationPendingConfirmation(value.pendingConfirmation);
  const receipt =
    value.receipt === undefined
      ? undefined
      : parseWorkflowFinalizationReceiptReference(value.receipt);
  const transactionId =
    value.transactionId === undefined
      ? undefined
      : safeId(value.transactionId, `${label} transactionId`);
  if (value.status === "awaiting-confirmation" && !pendingConfirmation) {
    throw new Error(
      `${label} awaiting-confirmation state is missing its action`,
    );
  }
  const revision = nonNegativeInteger(value.revision, `${label} revision`);
  const planRevision = nonNegativeInteger(
    value.planRevision,
    `${label} planRevision`,
  );
  if (planRevision > revision) {
    throw new Error(`${label} plan revision is newer than Run revision`);
  }
  if (
    pendingConfirmation &&
    (pendingConfirmation.planRevision !== planRevision ||
      pendingConfirmation.planHash !== value.planHash ||
      pendingConfirmation.sourceActionId !== value.sourceActionId)
  ) {
    throw new Error(`${label} pending confirmation identity is invalid`);
  }
  if (pendingConfirmation && pendingConfirmation.revision !== revision) {
    throw new Error(`${label} pending confirmation revision is invalid`);
  }
  if (value.status !== "awaiting-confirmation" && pendingConfirmation) {
    throw new Error(`${label} has an unexpected pending confirmation`);
  }
  if (
    value.confirmationActionId !== undefined &&
    value.status === "awaiting-confirmation"
  ) {
    if (value.confirmationCount === undefined) {
      throw new Error(`${label} confirmation count is missing`);
    }
  }
  const confirmationCount =
    value.confirmationCount === undefined
      ? value.confirmationActionId === undefined
        ? 0
        : 1
      : nonNegativeInteger(
          value.confirmationCount,
          `${label} confirmationCount`,
        );
  if (
    (confirmationCount === 0 && value.confirmationActionId !== undefined) ||
    (confirmationCount > 0 && value.confirmationActionId === undefined)
  ) {
    throw new Error(`${label} confirmation identity is invalid`);
  }
  if (value.status === "committed" && !receipt) {
    throw new Error(`${label} terminal state is missing its receipt`);
  }
  if (
    value.status === "rolled-back" &&
    transactionId !== undefined &&
    !receipt
  ) {
    throw new Error(`${label} terminal state is missing its receipt`);
  }
  if (
    receipt &&
    value.status !== "committed" &&
    value.status !== "rolled-back"
  ) {
    throw new Error(`${label} has a receipt in an in-progress state`);
  }
  if (receipt && !transactionId) {
    throw new Error(`${label} receipt is missing its transaction id`);
  }
  if (receipt && transactionId !== receipt.transactionId) {
    throw new Error(`${label} receipt transaction identity is invalid`);
  }
  if (
    receipt &&
    ((value.status === "committed" && receipt.status !== "committed") ||
      (value.status === "rolled-back" && receipt.status !== "rolled-back"))
  ) {
    throw new Error(`${label} receipt status does not match its state`);
  }
  const state: WorkflowFinalizationState = {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    status: value.status as WorkflowFinalizationState["status"],
    planHash: boundedHash(value.planHash, `${label} planHash`),
    revision,
    sourceActionId: safeId(value.sourceActionId, `${label} sourceActionId`),
    planRevision,
    ...(pendingConfirmation ? { pendingConfirmation } : {}),
    ...(value.confirmationActionId !== undefined
      ? {
          confirmationActionId: safeId(
            value.confirmationActionId,
            `${label} confirmationActionId`,
          ),
        }
      : {}),
    ...(confirmationCount > 0 ? { confirmationCount } : {}),
    ...(transactionId !== undefined ? { transactionId } : {}),
    ...(receipt ? { receipt } : {}),
  };
  const maxBytes = profile?.bounds.finalizationPlanBytes;
  if (
    maxBytes !== undefined &&
    Buffer.byteLength(JSON.stringify(state), "utf8") > maxBytes
  ) {
    throw new Error(`${label} exceeds its configured bound`);
  }
  return state;
}

function parseMaterialIdentity(
  value: unknown,
  label: string,
): WorkflowFinalizationMaterialIdentity {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, new Set(["exists", "bytes", "sha256"]), label);
  if (typeof value.exists !== "boolean")
    throw new Error(`${label}.exists must be boolean`);
  const bytes = nonNegativeInteger(value.bytes, `${label}.bytes`);
  const digest =
    value.sha256 === null ? null : boundedHash(value.sha256, `${label}.sha256`);
  if (
    (!value.exists && (bytes !== 0 || digest !== null)) ||
    (value.exists && digest === null)
  ) {
    throw new Error(`${label} identity is inconsistent`);
  }
  return { exists: value.exists, bytes, sha256: digest };
}

export function parseOperationState(
  value: unknown,
  label: string,
): WorkflowFinalizationPlannedOperation["precondition"] {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, new Set(["source", "target"]), label);
  return {
    source:
      value.source === null
        ? null
        : parseMaterialIdentity(value.source, `${label}.source`),
    target: parseMaterialIdentity(value.target, `${label}.target`),
  };
}

export function parsePlannedOperation(
  value: unknown,
  index: number,
): WorkflowFinalizationPlannedOperation {
  const label = `Workflow finalization planned operation ${index}`;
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
    ]),
    label,
  );
  if (
    value.kind !== "write" &&
    value.kind !== "remove" &&
    value.kind !== "move"
  ) {
    throw new Error(`${label} kind is invalid`);
  }
  if (value.source !== null && value.source !== undefined) {
    normalizePath(value.source, `${label} source`);
  }
  if (value.stagedPath !== null && value.stagedPath !== undefined) {
    normalizePath(value.stagedPath, `${label} stagedPath`);
  }
  if (value.backupPath !== null && value.backupPath !== undefined) {
    normalizePath(value.backupPath, `${label} backupPath`);
  }
  if (value.quarantinePath !== null && value.quarantinePath !== undefined) {
    normalizePath(value.quarantinePath, `${label} quarantinePath`);
  }
  const contentHash =
    value.contentHash === null
      ? null
      : boundedHash(value.contentHash, `${label} contentHash`);
  const contentBytes = nonNegativeInteger(
    value.contentBytes,
    `${label} contentBytes`,
  );
  if (typeof value.requiresConfirmation !== "boolean") {
    throw new Error(`${label} requiresConfirmation must be boolean`);
  }
  const planned: WorkflowFinalizationPlannedOperation = {
    id: safeId(value.id, `${label} id`),
    kind: value.kind,
    rootId: safeId(value.rootId, `${label} rootId`),
    source:
      value.source === null || value.source === undefined
        ? null
        : String(value.source),
    target: normalizePath(value.target, `${label} target`),
    stagedPath:
      value.stagedPath === null || value.stagedPath === undefined
        ? null
        : String(value.stagedPath),
    backupPath:
      value.backupPath === null || value.backupPath === undefined
        ? null
        : String(value.backupPath),
    quarantinePath:
      value.quarantinePath === null || value.quarantinePath === undefined
        ? null
        : String(value.quarantinePath),
    precondition: parseOperationState(
      value.precondition,
      `${label} precondition`,
    ),
    expectedPostState: parseOperationState(
      value.expectedPostState,
      `${label} expectedPostState`,
    ),
    contentHash,
    contentBytes,
    requiresConfirmation: value.requiresConfirmation,
  };
  if (
    planned.kind === "write" &&
    (planned.source !== null ||
      planned.contentHash === null ||
      !planned.expectedPostState.target.exists ||
      planned.expectedPostState.source !== null ||
      planned.contentBytes !== planned.expectedPostState.target.bytes ||
      planned.contentHash !== planned.expectedPostState.target.sha256)
  ) {
    throw new Error(`${label} write identity is invalid`);
  }
  if (
    planned.kind === "remove" &&
    (planned.source !== null ||
      planned.contentHash !== null ||
      planned.contentBytes !== 0 ||
      planned.expectedPostState.source !== null ||
      planned.expectedPostState.target.exists)
  ) {
    throw new Error(`${label} remove identity is invalid`);
  }
  if (
    planned.kind === "move" &&
    (planned.source === null ||
      planned.precondition.source === null ||
      planned.contentHash !== planned.precondition.source.sha256 ||
      planned.contentBytes !== planned.precondition.source.bytes ||
      planned.expectedPostState.source?.exists !== false ||
      !sameIdentity(
        planned.expectedPostState.target,
        planned.precondition.source,
      ))
  ) {
    throw new Error(`${label} move identity is invalid`);
  }
  return planned;
}

export function parseTimestamp(value: unknown, label: string): string {
  const result = boundedText(value, label);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(result)) {
    throw new Error(`${label} must be an ISO timestamp`);
  }
  return result;
}

export function parseActionId(value: unknown, label: string): string | null {
  return value === null ? null : safeId(value, label);
}

export function parseConfirmationRecord(
  value: unknown,
  label: string,
): WorkflowFinalizationConfirmationRecord {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "decisionId",
      "actionId",
      "sourceActionId",
      "planHash",
      "revision",
      "choiceId",
      "reviewer",
      "rationaleHash",
      "confirmedAt",
    ]),
    label,
  );
  const reviewer = value.reviewer;
  if (!isRecord(reviewer))
    throw new Error(`${label}.reviewer must be an object`);
  assertKnownFields(
    reviewer,
    new Set(["subject", "authorities"]),
    `${label}.reviewer`,
  );
  if (
    !Array.isArray(reviewer.authorities) ||
    reviewer.authorities.length > 64
  ) {
    throw new Error(`${label}.reviewer.authorities must be a bounded array`);
  }
  const authorities = reviewer.authorities.map((entry) =>
    boundedText(entry, `${label}.reviewer.authorities`),
  );
  if (new Set(authorities).size !== authorities.length) {
    throw new Error(
      `${label}.reviewer.authorities must not contain duplicates`,
    );
  }
  const sortedAuthorities = [...authorities].sort((left, right) =>
    left.localeCompare(right),
  );
  if (JSON.stringify(authorities) !== JSON.stringify(sortedAuthorities)) {
    throw new Error(`${label}.reviewer.authorities must be sorted`);
  }
  return {
    decisionId: safeId(value.decisionId, `${label}.decisionId`),
    actionId: safeId(value.actionId, `${label}.actionId`),
    sourceActionId: safeId(value.sourceActionId, `${label}.sourceActionId`),
    planHash: boundedHash(value.planHash, `${label}.planHash`),
    revision: nonNegativeInteger(value.revision, `${label}.revision`),
    choiceId:
      value.choiceId === "confirm"
        ? "confirm"
        : (() => {
            throw new Error(`${label}.choiceId is invalid`);
          })(),
    reviewer: {
      subject: boundedText(reviewer.subject, `${label}.reviewer.subject`),
      authorities,
    },
    rationaleHash:
      value.rationaleHash === null
        ? null
        : boundedHash(value.rationaleHash, `${label}.rationaleHash`),
    confirmedAt: parseTimestamp(value.confirmedAt, `${label}.confirmedAt`),
  };
}

function parseCleanupEntry(
  value: unknown,
  index: number,
): WorkflowFinalizationCleanupEntry {
  const label = `Workflow finalization cleanup entry ${index}`;
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set(["operationId", "role", "path", "expected", "status"]),
    label,
  );
  if (
    value.role !== "staged" &&
    value.role !== "backup" &&
    value.role !== "quarantine"
  ) {
    throw new Error(`${label}.role is invalid`);
  }
  if (
    value.status !== "pending" &&
    value.status !== "cleaned" &&
    value.status !== "missing"
  ) {
    throw new Error(`${label}.status is invalid`);
  }
  return {
    operationId: safeId(value.operationId, `${label}.operationId`),
    role: value.role,
    path: normalizePath(value.path, `${label}.path`),
    expected: parseMaterialIdentity(value.expected, `${label}.expected`),
    status: value.status,
  };
}

export function parseCleanup(
  value: unknown,
  label: string,
): WorkflowFinalizationCleanup {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, new Set(["status", "entries"]), label);
  if (value.status !== "pending" && value.status !== "completed") {
    throw new Error(`${label}.status is invalid`);
  }
  if (!Array.isArray(value.entries) || value.entries.length > 768) {
    throw new Error(`${label}.entries are outside their bound`);
  }
  const entries = value.entries.map((entry, index) =>
    parseCleanupEntry(entry, index),
  );
  const keys = entries.map(
    (entry) => `${entry.operationId}:${entry.role}:${entry.path}`,
  );
  if (new Set(keys).size !== keys.length) {
    throw new Error(`${label}.entries must be unique`);
  }
  if (
    value.status === "completed" &&
    entries.some((entry) => entry.status === "pending")
  ) {
    throw new Error(`${label}.completed state has pending entries`);
  }
  return { status: value.status, entries };
}

function cleanupEntryKey(
  entry: Pick<WorkflowFinalizationCleanupEntry, "operationId" | "role">,
): string {
  return `${entry.operationId}:${entry.role}`;
}

export function validateCleanupEntries(
  expected: readonly WorkflowFinalizationCleanupEntry[],
  actual: WorkflowFinalizationCleanup,
  label: string,
): void {
  if (expected.length !== actual.entries.length) {
    throw new Error(`${label}.entries do not match transaction operations`);
  }
  const expectedByKey = new Map(
    expected.map((entry) => [cleanupEntryKey(entry), entry]),
  );
  const actualKeys = new Set<string>();
  for (const entry of actual.entries) {
    const key = cleanupEntryKey(entry);
    const expectedEntry = expectedByKey.get(key);
    if (
      !expectedEntry ||
      actualKeys.has(key) ||
      entry.path !== expectedEntry.path ||
      !sameIdentity(entry.expected, expectedEntry.expected)
    ) {
      throw new Error(`${label}.entry identity is invalid`);
    }
    actualKeys.add(key);
  }
}

export function receiptCleanupEntries(
  operations: readonly WorkflowFinalizationOperationReceipt[],
): WorkflowFinalizationCleanupEntry[] {
  const entries: WorkflowFinalizationCleanupEntry[] = [];
  for (const operation of operations) {
    const values: Array<{
      role: WorkflowFinalizationCleanupEntry["role"];
      path: string | null;
      expected: WorkflowFinalizationMaterialIdentity;
    }> = [
      {
        role: "staged",
        path: operation.stagedPath,
        expected: operation.expectedPostState.target,
      },
      {
        role: "backup",
        path: operation.backupPath,
        expected: operation.precondition.target,
      },
      {
        role: "quarantine",
        path: operation.quarantinePath,
        expected:
          operation.kind === "remove"
            ? operation.precondition.target
            : (operation.precondition.source ?? materialIdentity(null)),
      },
    ];
    for (const value of values) {
      if (!value.path || !value.expected.exists) continue;
      entries.push({
        operationId: operation.id,
        role: value.role,
        path: value.path,
        expected: value.expected,
        status: "pending",
      });
    }
  }
  return entries;
}

export function parseTransactionEvent(
  value: unknown,
  index: number,
): WorkflowFinalizationTransactionEvent {
  const label = `Workflow finalization transaction event ${index}`;
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set(["sequence", "type", "operationId", "boundary", "timestamp"]),
    label,
  );
  const eventTypes = new Set<WorkflowFinalizationEventType>([
    "prepared",
    "applying",
    "operation-staged",
    "operation-started",
    "operation-completed",
    "operation-quarantined",
    "operation-published",
    "operation-verified",
    "committing",
    "receipt-written",
    "committed",
    "rolling-back",
    "operation-rolled-back",
    "rolled-back",
    "cleanup-started",
    "cleanup-item",
    "cleanup-completed",
  ]);
  if (
    typeof value.type !== "string" ||
    !eventTypes.has(value.type as WorkflowFinalizationEventType)
  ) {
    throw new Error(`${label}.type is invalid`);
  }
  const boundary = boundedText(value.boundary, `${label}.boundary`);
  if (
    !WORKFLOW_FINALIZATION_BOUNDARY_PHASES.some(
      (phase) => boundary === phase || boundary.startsWith(`${phase}:`),
    )
  ) {
    throw new Error(`${label}.boundary is invalid`);
  }
  return {
    sequence: nonNegativeInteger(value.sequence, `${label}.sequence`),
    type: value.type as WorkflowFinalizationEventType,
    operationId:
      value.operationId === null
        ? null
        : safeId(value.operationId, `${label}.operationId`),
    boundary,
    timestamp: parseTimestamp(value.timestamp, `${label}.timestamp`),
  };
}
