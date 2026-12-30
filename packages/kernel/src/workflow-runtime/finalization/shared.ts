import path from "node:path";

import {
  atomicWriteContainedText,
  moveContainedFile,
  removeContainedFile,
} from "../../engine/contained-atomic-write.js";
import {
  ensureProtectedProjectDirectory,
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from "../../engine/protected-project-path.js";
import { writeEngineRunText } from "../../engine/protected-run-file.js";
import type {
  WorkflowDurabilityProfile,
  WorkflowFinalizationCleanupEntry,
  WorkflowFinalizationMaterialIdentity,
  WorkflowFinalizationOperation,
  WorkflowFinalizationPlannedOperation,
} from "../../types.js";
import { sha256, stableValue } from "../../util.js";

import { invokeFault } from "./faults.js";
import type {
  WorkflowFinalizationBoundary,
  WorkflowFinalizationBoundaryPhase,
} from "./schema.js";
import type {
  WorkflowFinalizationTransaction,
  WorkflowFinalizationTransactionOperation,
} from "./transaction.js";

export const WORKFLOW_FINALIZATION_TRANSACTION_PATH =
  ".badger/finalization/transaction.json";

const PROTECTED_RUNTIME_DIRECTORY = ".badger";

export function normalizePath(
  value: unknown,
  label: string,
  allowDot = false,
): string {
  if (typeof value !== "string") throw new Error(`${label} must be a string`);
  const normalized = value.trim().replaceAll("\\", "/");
  if (allowDot && (normalized === "." || normalized === "")) return "";
  if (
    normalized.length === 0 ||
    path.posix.isAbsolute(normalized) ||
    path.win32.isAbsolute(normalized) ||
    /^(?:~|[\\/]|[A-Za-z]:)/u.test(normalized)
  ) {
    throw new Error(`${label} must be relative`);
  }
  const segments = normalized.split("/");
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    ) ||
    /[*?]/u.test(normalized)
  ) {
    throw new Error(`${label} must be a safe relative path`);
  }
  return segments.join("/");
}

export function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return (
    relative === "" ||
    (!path.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`))
  );
}

export function joinRelative(root: string, child: string): string {
  return root.length > 0 ? `${root}/${child}` : child;
}

export function isRelativePathWithin(root: string, candidate: string): boolean {
  return root === "" || candidate === root || candidate.startsWith(`${root}/`);
}

export function isProtectedRuntimePath(relative: string): boolean {
  return (
    relative === PROTECTED_RUNTIME_DIRECTORY ||
    relative.startsWith(`${PROTECTED_RUNTIME_DIRECTORY}/`)
  );
}

export function materialIdentity(
  content: string | null,
): WorkflowFinalizationMaterialIdentity {
  if (content === null) return { exists: false, bytes: 0, sha256: null };
  return {
    exists: true,
    bytes: Buffer.byteLength(content, "utf8"),
    sha256: sha256(content),
  };
}

export function sameIdentity(
  left: WorkflowFinalizationMaterialIdentity,
  right: WorkflowFinalizationMaterialIdentity,
): boolean {
  return (
    left.exists === right.exists &&
    left.bytes === right.bytes &&
    left.sha256 === right.sha256
  );
}

export async function readMaterial(
  root: string,
  relative: string,
  maxBytes: number,
): Promise<{
  identity: WorkflowFinalizationMaterialIdentity;
  content: string | null;
}> {
  const inspection = await inspectProtectedProjectPath(root, relative, {
    label: `Workflow finalization target ${relative}`,
    expected: "any",
  });
  if (!inspection.exists)
    return { identity: materialIdentity(null), content: null };
  if (inspection.kind !== "file") {
    throw new Error(
      `Workflow finalization target is not a regular file: ${relative}`,
    );
  }
  const result = await readProtectedProjectFile(root, relative, maxBytes, {
    label: `Workflow finalization target ${relative}`,
  });
  let content: string;
  try {
    content = new TextDecoder("utf-8", { fatal: true }).decode(result.bytes);
  } catch (error) {
    throw new Error(
      `Workflow finalization target is not valid UTF-8: ${relative}`,
      {
        cause: error,
      },
    );
  }
  return { identity: materialIdentity(content), content };
}

export function profileBound(
  profile: WorkflowDurabilityProfile,
  key:
    | "finalizationPlanBytes"
    | "finalizationTransactionBytes"
    | "finalizationReceiptBytes"
    | "finalizationContentBytes"
    | "finalizationOperationCount"
    | "finalizationEventCount",
): number {
  const value = profile.bounds[key];
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 1) {
    throw new Error(`Workflow finalization bound is missing: ${key}`);
  }
  return value;
}

export type WorkflowFinalizationEventType =
  | "prepared"
  | "applying"
  | "operation-staged"
  | "operation-started"
  | "operation-completed"
  | "operation-quarantined"
  | "operation-published"
  | "operation-verified"
  | "committing"
  | "receipt-written"
  | "committed"
  | "rolling-back"
  | "operation-rolled-back"
  | "rolled-back"
  | "cleanup-started"
  | "cleanup-item"
  | "cleanup-completed";

export class WorkflowFinalizationConflictError extends Error {
  constructor(readonly paths: readonly string[]) {
    super(
      `Workflow finalization observed an unknown file identity: ${paths.join(", ")}`,
    );
    this.name = "WorkflowFinalizationConflictError";
  }
}

export function sameStableValue(left: unknown, right: unknown): boolean {
  return (
    JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right))
  );
}

export function transactionMaxBytes(
  profile: WorkflowDurabilityProfile,
): number {
  return profileBound(profile, "finalizationTransactionBytes");
}

export function receiptMaxBytes(profile: WorkflowDurabilityProfile): number {
  return profileBound(profile, "finalizationReceiptBytes");
}

export function contentMaxBytes(profile: WorkflowDurabilityProfile): number {
  return profileBound(profile, "finalizationContentBytes");
}

function serializeTransaction(
  transaction: WorkflowFinalizationTransaction,
): string {
  return `${JSON.stringify(stableValue(transaction), null, 2)}\n`;
}

export async function writeTransaction(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  transaction: WorkflowFinalizationTransaction,
  options: { exclusive?: boolean } = {},
): Promise<void> {
  const serialized = serializeTransaction(transaction);
  const maxBytes = transactionMaxBytes(profile);
  if (Buffer.byteLength(serialized, "utf8") > maxBytes) {
    throw new Error(
      `Workflow finalization transaction exceeds ${maxBytes} bytes`,
    );
  }
  await writeEngineRunText(
    runRoot,
    WORKFLOW_FINALIZATION_TRANSACTION_PATH,
    serialized,
    maxBytes,
    "Workflow finalization transaction",
    { exclusive: options.exclusive, maxBytes },
  );
}

export async function appendTransactionEvent(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  transaction: WorkflowFinalizationTransaction,
  type: WorkflowFinalizationEventType,
  boundary: WorkflowFinalizationBoundary,
  operationId: string | null = boundary.operationId ?? null,
): Promise<void> {
  if (
    transaction.events.length >= profileBound(profile, "finalizationEventCount")
  ) {
    throw new Error(
      "Workflow finalization transaction event bound is exhausted",
    );
  }
  const timestamp = new Date().toISOString();
  transaction.events.push({
    sequence: transaction.events.length + 1,
    type,
    operationId,
    boundary: boundary.path
      ? `${boundary.phase}:${boundary.path}`
      : boundary.phase,
    timestamp,
  });
  transaction.updatedAt = timestamp;
  await writeTransaction(runRoot, profile, transaction);
  await invokeFault(boundary);
}

function basePath(root: string, relative: string, label: string): string {
  const normalized = normalizePath(relative, label);
  const resolved = path.resolve(root, ...normalized.split("/"));
  if (!isInside(root, resolved))
    throw new Error(`${label} escapes its managed root`);
  return resolved;
}

export async function writeBaseText(
  root: string,
  relative: string,
  content: string,
  maxBytes: number,
  beforeCommit?: () => void | Promise<void>,
): Promise<void> {
  if (Buffer.byteLength(content, "utf8") > maxBytes) {
    throw new Error(
      "Workflow finalization content exceeds its configured bound",
    );
  }
  await atomicWriteContainedText(
    basePath(root, relative, "Workflow finalization write target"),
    content,
    {
      containedRoot: path.resolve(root),
      beforeCommit,
    },
  );
}

export async function removeBaseFile(
  root: string,
  relative: string,
  beforeRemove?: () => void | Promise<void>,
): Promise<boolean> {
  const inspection = await inspectProtectedProjectPath(
    root,
    normalizePath(relative, "Workflow finalization remove target"),
    { label: "Workflow finalization remove target", expected: "file" },
  );
  if (!inspection.exists) return false;
  try {
    return await removeContainedFile(inspection.target, {
      containedRoot: inspection.projectRoot,
      beforeRemove,
    });
  } catch (error) {
    if (
      error instanceof Error &&
      /Contained file removal target changed before removal/u.test(
        error.message,
      )
    ) {
      throw new WorkflowFinalizationConflictError([relative]);
    }
    throw error;
  }
}

export async function moveBaseFile(
  root: string,
  source: string,
  destination: string,
  beforeMove?: () => void | Promise<void>,
  beforeSourceUnlink?: () => void | Promise<void>,
): Promise<boolean> {
  const destinationParent = path.posix.dirname(destination);
  if (destinationParent !== ".") {
    await ensureProtectedProjectDirectory(
      path.resolve(root),
      destinationParent,
      {
        label: "Workflow finalization move destination parent",
      },
    );
  }
  try {
    return await moveContainedFile(
      basePath(root, source, "Workflow finalization move source"),
      basePath(root, destination, "Workflow finalization move destination"),
      {
        containedRoot: path.resolve(root),
        beforeMove,
        beforeSourceUnlink,
      },
    );
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code;
    if (
      code === "EEXIST" ||
      (error instanceof Error &&
        /Contained file move (?:source|destination) (?:changed|must be missing)|Contained file move (?:parent|identity) changed/u.test(
          error.message,
        ))
    ) {
      throw new WorkflowFinalizationConflictError([source, destination]);
    }
    throw error;
  }
}

export interface OperationMaterial {
  source: {
    identity: WorkflowFinalizationMaterialIdentity;
    content: string | null;
  } | null;
  target: {
    identity: WorkflowFinalizationMaterialIdentity;
    content: string | null;
  };
  staged: {
    identity: WorkflowFinalizationMaterialIdentity;
    content: string | null;
  } | null;
  backup: {
    identity: WorkflowFinalizationMaterialIdentity;
    content: string | null;
  } | null;
  quarantine: {
    identity: WorkflowFinalizationMaterialIdentity;
    content: string | null;
  } | null;
}

export async function operationMaterial(
  root: string,
  operation: WorkflowFinalizationPlannedOperation,
  maxBytes: number,
): Promise<OperationMaterial> {
  const target = await readMaterial(root, operation.target, maxBytes);
  const source =
    operation.source === null
      ? null
      : await readMaterial(root, operation.source, maxBytes);
  const staged =
    operation.stagedPath === null
      ? null
      : await readMaterial(root, operation.stagedPath, maxBytes);
  const backup =
    operation.backupPath === null
      ? null
      : await readMaterial(root, operation.backupPath, maxBytes);
  const quarantine =
    operation.quarantinePath === null
      ? null
      : await readMaterial(root, operation.quarantinePath, maxBytes);
  return { source, target, staged, backup, quarantine };
}

export function operationMatches(
  actual: OperationMaterial,
  expected:
    | WorkflowFinalizationPlannedOperation["precondition"]
    | WorkflowFinalizationPlannedOperation["expectedPostState"],
): boolean {
  return (
    ((actual.source === null && expected.source === null) ||
      (actual.source !== null &&
        expected.source !== null &&
        sameIdentity(actual.source.identity, expected.source))) &&
    sameIdentity(actual.target.identity, expected.target)
  );
}

export function operationSourceExpected(
  operation: WorkflowFinalizationPlannedOperation,
): WorkflowFinalizationMaterialIdentity {
  if (!operation.precondition.source) {
    return materialIdentity(null);
  }
  return operation.precondition.source;
}

export function operationTargetExpected(
  operation: WorkflowFinalizationPlannedOperation,
): WorkflowFinalizationMaterialIdentity {
  return operation.precondition.target;
}

export function operationPostSourceExpected(
  operation: WorkflowFinalizationPlannedOperation,
): WorkflowFinalizationMaterialIdentity {
  if (!operation.expectedPostState.source) {
    return materialIdentity(null);
  }
  return operation.expectedPostState.source;
}

export function operationPostTargetExpected(
  operation: WorkflowFinalizationPlannedOperation,
): WorkflowFinalizationMaterialIdentity {
  return operation.expectedPostState.target;
}

export function storageContentExpected(
  operation: WorkflowFinalizationTransactionOperation,
  role: "staged" | "backup" | "quarantine",
): string | null {
  if (role === "staged") {
    return operation.kind === "write" ? operation.content : null;
  }
  if (role === "backup") return operation.previousTargetContent;
  return operation.kind === "remove"
    ? operation.previousTargetContent
    : operation.kind === "move"
      ? operation.previousSourceContent
      : null;
}

function storageMaterial(
  actual: OperationMaterial,
  role: "staged" | "backup" | "quarantine",
): OperationMaterial[typeof role] {
  return actual[role];
}

export function storageMatchesContent(
  actual: OperationMaterial,
  role: "staged" | "backup" | "quarantine",
  content: string,
): boolean {
  const material = storageMaterial(actual, role);
  return Boolean(
    material?.identity.exists &&
    sameIdentity(material.identity, materialIdentity(content)),
  );
}

export function storagePath(
  operation: WorkflowFinalizationTransactionOperation,
  role: "staged" | "backup" | "quarantine",
): string | null {
  return role === "staged"
    ? operation.stagedPath
    : role === "backup"
      ? operation.backupPath
      : operation.quarantinePath;
}

function storageIsExpectedOrMissing(
  actual: OperationMaterial,
  operation: WorkflowFinalizationTransactionOperation,
  role: "staged" | "backup" | "quarantine",
): boolean {
  const material = storageMaterial(actual, role);
  const expected = storageContentExpected(operation, role);
  if (material === null) return expected === null;
  if (!material.identity.exists) return true;
  return (
    expected !== null &&
    sameIdentity(material.identity, materialIdentity(expected))
  );
}

function operationStorageUnknownPaths(
  operation: WorkflowFinalizationTransactionOperation,
  actual: OperationMaterial,
): string[] {
  return (["staged", "backup", "quarantine"] as const).flatMap((role) => {
    const material = storageMaterial(actual, role);
    if (!material || storageIsExpectedOrMissing(actual, operation, role)) {
      return [];
    }
    return [storagePath(operation, role)!];
  });
}

type OperationProgress =
  "previous" | "staged" | "source-quarantined" | "target-published" | "post";

export function operationProgress(
  operation: WorkflowFinalizationTransactionOperation,
  actual: OperationMaterial,
): OperationProgress | null {
  const sourcePre =
    operation.source === null ||
    (actual.source !== null &&
      sameIdentity(actual.source.identity, operationSourceExpected(operation)));
  const sourcePost =
    operation.source === null ||
    (actual.source !== null &&
      sameIdentity(
        actual.source.identity,
        operationPostSourceExpected(operation),
      ));
  const targetPre = sameIdentity(
    actual.target.identity,
    operationTargetExpected(operation),
  );
  const targetPost = sameIdentity(
    actual.target.identity,
    operationPostTargetExpected(operation),
  );
  if (operation.kind === "write") {
    if (targetPost) return "post";
    if (targetPre) {
      return actual.staged?.identity.exists ? "staged" : "previous";
    }
    if (!actual.target.identity.exists && actual.staged?.identity.exists) {
      return "staged";
    }
    return null;
  }
  if (operation.kind === "remove") {
    if (targetPre) return "previous";
    if (targetPost) return "post";
    return null;
  }
  if (sourcePre && targetPre) return "previous";
  if (sourcePost && targetPre) return "source-quarantined";
  if (sourcePost && !actual.target.identity.exists) return "source-quarantined";
  if (sourcePre && targetPost) return "source-quarantined";
  if (sourcePost && targetPost) return "post";
  return null;
}

export function transactionOperationContent(
  operation: WorkflowFinalizationOperation,
  material: OperationMaterial,
): string | null {
  if (operation.kind === "write") return operation.content;
  if (operation.kind === "move") {
    if (!material.source || material.source.content === null) {
      throw new Error(
        `Workflow finalization move source is not readable: ${operation.source}`,
      );
    }
    return material.source.content;
  }
  return null;
}

export function cleanupMissingIsExpectedFor(
  operations: ReadonlyArray<{
    id: string;
    kind: "write" | "remove" | "move";
    status: string;
  }>,
  events: ReadonlyArray<{
    type: WorkflowFinalizationEventType;
    operationId: string | null;
    boundary: string;
  }>,
  entry: WorkflowFinalizationCleanupEntry,
): boolean {
  const operation = operations.find(
    (candidate) => candidate.id === entry.operationId,
  );
  if (!operation) return false;
  if (
    operation.status === "rolled-back" &&
    events.some(
      (event) =>
        event.type === "operation-rolled-back" &&
        event.operationId === operation.id &&
        event.boundary.startsWith("rollback-verified"),
    )
  ) {
    return true;
  }
  if (
    entry.role === "staged" &&
    operation.kind === "write" &&
    events.some(
      (event) =>
        event.type === "operation-published" &&
        event.operationId === operation.id &&
        event.boundary.startsWith("target-published"),
    )
  ) {
    return true;
  }
  return (
    entry.role === "quarantine" &&
    operation.kind === "move" &&
    events.some(
      (event) =>
        event.type === "operation-published" &&
        event.operationId === operation.id &&
        event.boundary.startsWith("target-published"),
    )
  );
}

export async function currentOperation(
  root: string,
  operation: WorkflowFinalizationTransactionOperation,
  profile: WorkflowDurabilityProfile,
): Promise<OperationMaterial> {
  return operationMaterial(root, operation, contentMaxBytes(profile));
}

export function operationCanResume(
  operation: WorkflowFinalizationTransactionOperation,
  actual: OperationMaterial,
  allowDurableContent = false,
): boolean {
  return (
    operationStorageUnknownPaths(operation, actual).length === 0 &&
    operationProgress(operation, actual) !== null &&
    operationStorageMissingRequiredPaths(operation, actual, allowDurableContent)
      .length === 0
  );
}

function operationStorageMissingRequiredPaths(
  operation: WorkflowFinalizationTransactionOperation,
  actual: OperationMaterial,
  allowDurableContent = false,
): string[] {
  const missing: string[] = [];
  const has = (role: "staged" | "backup" | "quarantine") =>
    actual[role]?.identity.exists === true;
  const progress = operationProgress(operation, actual);
  if (
    operation.kind === "write" &&
    progress === "post" &&
    operation.precondition.target.exists &&
    !has("backup")
  ) {
    if (operation.backupPath) missing.push(operation.backupPath);
  }
  if (
    operation.kind === "remove" &&
    progress === "post" &&
    operation.precondition.target.exists &&
    !has("quarantine")
  ) {
    if (operation.quarantinePath) missing.push(operation.quarantinePath);
  }
  if (
    operation.kind === "move" &&
    progress === "source-quarantined" &&
    !allowDurableContent &&
    !has("quarantine")
  ) {
    if (operation.quarantinePath) missing.push(operation.quarantinePath);
  }
  if (
    operation.kind === "move" &&
    progress === "post" &&
    operation.precondition.target.exists &&
    !has("backup")
  ) {
    if (operation.backupPath) missing.push(operation.backupPath);
  }
  return missing;
}

export function operationConflictPaths(
  operation: WorkflowFinalizationTransactionOperation,
  actual: OperationMaterial,
): string[] {
  return uniqueStrings([
    ...operationStorageUnknownPaths(operation, actual),
    ...operationStorageMissingRequiredPaths(operation, actual),
    operation.target,
    ...(operation.source ? [operation.source] : []),
  ]);
}

export function hasTransactionEvent(
  transaction: WorkflowFinalizationTransaction,
  type: WorkflowFinalizationEventType,
  operationId: string | null,
  boundary: WorkflowFinalizationBoundaryPhase,
): boolean {
  return transaction.events.some(
    (event) =>
      event.type === type &&
      event.operationId === operationId &&
      event.boundary.startsWith(boundary),
  );
}

export function hasTransactionPathEvent(
  transaction: WorkflowFinalizationTransaction,
  type: WorkflowFinalizationEventType,
  operationId: string,
  phase: WorkflowFinalizationBoundaryPhase,
  relativePath: string,
): boolean {
  return transaction.events.some(
    (event) =>
      event.type === type &&
      event.operationId === operationId &&
      event.boundary === `${phase}:${relativePath}`,
  );
}

export function uniqueStrings(values: readonly string[]): string[] {
  return [...new Set(values)].sort((left, right) => left.localeCompare(right));
}
