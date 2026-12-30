import { promises as fs } from "node:fs";
import path from "node:path";

import { inspectProtectedProjectPath } from "../../engine/protected-project-path.js";
import type { RuntimeIdentity, RunState } from "../../engine/types.js";
import type {
  WorkflowDurabilityProfile,
  WorkflowFinalizationConfirmationPolicy,
  WorkflowFinalizationDefinition,
  WorkflowFinalizationMaterialIdentity,
  WorkflowFinalizationOperation,
  WorkflowFinalizationPlannedOperation,
  WorkflowFinalizationPreview,
} from "../../types.js";
import { sha256, stableValue } from "../../util.js";
import { parseExecutionIdentity } from "../execution.js";

import {
  HASH_PATTERN,
  WORKFLOW_FINALIZATION_MAX_OPERATIONS,
  WORKFLOW_FINALIZATION_SCHEMA_VERSION,
  assertKnownFields,
  boundedHash,
  boundedText,
  isRecord,
  nonNegativeInteger,
  normalizeConfirmation,
  normalizeWorkflowFinalizationDefinition,
  nullableHash,
  parseActionId,
  parseFinalizationRoot,
  parsePlannedOperation,
  safeId,
} from "./schema.js";
import {
  WorkflowFinalizationConflictError,
  isInside,
  isProtectedRuntimePath,
  isRelativePathWithin,
  joinRelative,
  materialIdentity,
  profileBound,
  readMaterial,
  sameStableValue,
} from "./shared.js";

async function assertRoot(root: string, relative: string): Promise<void> {
  if (relative === "") {
    const stat = await fs.lstat(root);
    if (!stat.isDirectory() || stat.isSymbolicLink()) {
      throw new Error(
        "Workflow finalization approved root must be a real directory",
      );
    }
    return;
  }
  const inspection = await inspectProtectedProjectPath(root, relative, {
    label: `Workflow finalization approved root ${relative}`,
    expected: "directory",
  });
  if (!inspection.exists) {
    throw new Error(
      `Workflow finalization approved root is missing: ${relative}`,
    );
  }
}

function operationRequiresConfirmation(
  operation: WorkflowFinalizationOperation,
  confirmation: WorkflowFinalizationConfirmationPolicy,
): boolean {
  return (
    confirmation.required === true ||
    operation.requiresConfirmation === true ||
    operation.kind === "remove" ||
    operation.kind === "move"
  );
}

function identityForOperation(
  operation: WorkflowFinalizationOperation,
  rootPath: string,
  materialsByPath: Map<
    string,
    { identity: WorkflowFinalizationMaterialIdentity; content: string | null }
  >,
): WorkflowFinalizationPlannedOperation {
  const targetPath = joinRelative(rootPath, operation.target);
  const target = materialsByPath.get(targetPath);
  if (!target)
    throw new Error(
      `Workflow finalization target was not inspected: ${targetPath}`,
    );
  const sourcePath =
    operation.kind === "move" ? joinRelative(rootPath, operation.source) : null;
  const source = sourcePath ? materialsByPath.get(sourcePath) : undefined;
  if (sourcePath && !source) {
    throw new Error(
      `Workflow finalization source was not inspected: ${sourcePath}`,
    );
  }
  if (operation.kind === "move" && !source?.identity.exists) {
    throw new Error(
      `Workflow finalization move source is missing: ${sourcePath}`,
    );
  }
  const expectedTarget =
    operation.kind === "write"
      ? materialIdentity(operation.content)
      : operation.kind === "remove"
        ? materialIdentity(null)
        : source!.identity;
  const expectedSource =
    operation.kind === "move" ? materialIdentity(null) : null;
  return {
    id: operation.id,
    kind: operation.kind,
    rootId: operation.root,
    source: sourcePath,
    target: targetPath,
    stagedPath: null,
    backupPath: target.identity.exists ? null : null,
    quarantinePath: null,
    precondition: {
      source: source?.identity ?? null,
      target: target.identity,
    },
    expectedPostState: {
      source: expectedSource,
      target: expectedTarget,
    },
    contentHash:
      operation.kind === "write"
        ? sha256(operation.content)
        : operation.kind === "move"
          ? source!.identity.sha256
          : null,
    contentBytes:
      operation.kind === "write"
        ? Buffer.byteLength(operation.content, "utf8")
        : operation.kind === "move"
          ? source!.identity.bytes
          : 0,
    requiresConfirmation: operationRequiresConfirmation(operation, {
      required: false,
      reviewer: { subjects: [], authorities: [] },
      rationale: { required: false },
    }),
  };
}

export async function buildWorkflowFinalizationPreview(options: {
  baseRoot: string;
  state: RunState;
  execution: RuntimeIdentity;
  definition: WorkflowFinalizationDefinition;
  profile: WorkflowDurabilityProfile;
}): Promise<WorkflowFinalizationPreview> {
  const definition = normalizeWorkflowFinalizationDefinition(
    options.definition,
  );
  const operationBound = profileBound(
    options.profile,
    "finalizationOperationCount",
  );
  if (definition.operations.length > operationBound) {
    throw new Error(
      "Workflow finalization operation count exceeds its configured bound",
    );
  }
  const contentBound = profileBound(
    options.profile,
    "finalizationContentBytes",
  );
  for (const operation of definition.operations) {
    if (
      operation.kind === "write" &&
      Buffer.byteLength(operation.content, "utf8") > contentBound
    ) {
      throw new Error(
        "Workflow finalization write content exceeds its configured bound",
      );
    }
  }
  const currentSnapshots =
    options.state.workflowRuntime?.contentSnapshots ?? [];
  const contentSnapshotHash = currentSnapshots.at(-1)?.hash ?? null;
  const finalizationState = options.state.workflowRuntime?.finalization;
  const planRevision =
    finalizationState?.planRevision ??
    finalizationState?.pendingConfirmation?.planRevision ??
    options.state.workflowRuntime?.revision ??
    0;
  const planActionId =
    finalizationState?.pendingConfirmation?.sourceActionId ??
    options.state.pending ??
    null;
  if (definition.requireContentSnapshot && contentSnapshotHash === null) {
    throw new Error("Workflow finalization requires a content snapshot");
  }
  const currentReceipts = new Map(
    (options.state.workflowRuntime?.verificationReceipts ?? []).map(
      (receipt) => [receipt.receiptId, receipt],
    ),
  );
  const verificationReceiptIds = [
    ...(definition.requiredVerificationReceiptIds ?? []),
  ];
  for (const receiptId of verificationReceiptIds) {
    if (!currentReceipts.has(receiptId)) {
      throw new Error(
        `Workflow finalization verification receipt is missing: ${receiptId}`,
      );
    }
    if (currentReceipts.get(receiptId)?.status !== "passed") {
      throw new Error(
        `Workflow finalization verification receipt is not passed: ${receiptId}`,
      );
    }
  }
  const materialsByPath = new Map<
    string,
    { identity: WorkflowFinalizationMaterialIdentity; content: string | null }
  >();
  const roots = new Map(definition.roots.map((root) => [root.id, root.path]));
  for (const root of definition.roots) {
    await assertRoot(options.baseRoot, root.path);
  }
  for (const operation of definition.operations) {
    const rootPath = roots.get(operation.root)!;
    const paths = [
      joinRelative(rootPath, operation.target),
      ...(operation.kind === "move"
        ? [joinRelative(rootPath, operation.source)]
        : []),
    ];
    for (const relative of paths) {
      if (materialsByPath.has(relative)) continue;
      const material = await readMaterial(
        options.baseRoot,
        relative,
        contentBound,
      );
      materialsByPath.set(relative, material);
    }
  }
  const baseOperations = definition.operations.map((operation) => {
    const rootPath = roots.get(operation.root)!;
    return identityForOperation(operation, rootPath, materialsByPath);
  });
  const seed = {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    runId: options.state.runId,
    revision: planRevision,
    actionId: planActionId,
    roots: structuredClone(definition.roots),
    execution: structuredClone(options.execution),
    contentSnapshotHash,
    verificationReceiptIds: [...verificationReceiptIds].sort((left, right) =>
      left.localeCompare(right),
    ),
    operations: baseOperations,
  };
  const transactionId = `workflow-finalization-${sha256(
    JSON.stringify(stableValue(seed)),
  ).slice(0, 32)}`;
  const confirmation = normalizeConfirmation(definition.confirmation);
  const operations = baseOperations.map((operation) => {
    const rootPath = roots.get(operation.rootId)!;
    const prefix = `${joinRelative(rootPath, ".badger/finalization")}/${transactionId}`;
    const backupPath =
      operation.precondition.target.exists &&
      (operation.kind === "write" || operation.kind === "move")
        ? `${prefix}/${operation.id}.backup`
        : null;
    const stagedPath =
      operation.kind === "write" ? `${prefix}/${operation.id}.stage` : null;
    const quarantinePath =
      (operation.kind === "remove" && operation.precondition.target.exists) ||
      (operation.kind === "move" && operation.precondition.source?.exists)
        ? `${prefix}/${operation.id}.quarantine`
        : null;
    const declaration = definition.operations.find(
      (candidate) => candidate.id === operation.id,
    )!;
    return {
      ...operation,
      stagedPath,
      backupPath,
      quarantinePath,
      requiresConfirmation: operationRequiresConfirmation(
        declaration,
        confirmation,
      ),
    };
  });
  const requiresConfirmation = operations.some((operation) =>
    operationRequiresConfirmation(
      definition.operations.find((candidate) => candidate.id === operation.id)!,
      confirmation,
    ),
  );
  const cleanupEntryCount = operations.reduce(
    (count, operation) =>
      count +
      [
        operation.stagedPath,
        operation.backupPath,
        operation.quarantinePath,
      ].filter((relative) => relative !== null).length,
    0,
  );
  const estimatedEventCount =
    16 + operations.length * 11 + cleanupEntryCount * 2;
  if (
    estimatedEventCount >
    profileBound(options.profile, "finalizationEventCount")
  ) {
    throw new Error(
      "Workflow finalization event count exceeds its configured bound",
    );
  }
  for (const operation of operations) {
    const approvedRoot = path.resolve(
      options.baseRoot,
      ...(roots.get(operation.rootId) ?? "").split("/"),
    );
    if (
      operation.stagedPath &&
      !isInside(
        approvedRoot,
        path.resolve(options.baseRoot, operation.stagedPath),
      )
    ) {
      throw new Error(
        `Workflow finalization staging path escapes its approved root: ${operation.id}`,
      );
    }
    if (
      operation.backupPath &&
      !isInside(
        approvedRoot,
        path.resolve(options.baseRoot, operation.backupPath),
      )
    ) {
      throw new Error(
        `Workflow finalization backup path escapes its approved root: ${operation.id}`,
      );
    }
    if (
      operation.quarantinePath &&
      !isInside(
        approvedRoot,
        path.resolve(options.baseRoot, operation.quarantinePath),
      )
    ) {
      throw new Error(
        `Workflow finalization quarantine path escapes its approved root: ${operation.id}`,
      );
    }
  }
  const previewBase = {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-preview" as const,
    runId: options.state.runId,
    revision: planRevision,
    actionId: planActionId,
    transactionId,
    roots: structuredClone(definition.roots),
    execution: structuredClone(options.execution),
    contentSnapshotHash,
    verificationReceiptIds: [...verificationReceiptIds].sort((left, right) =>
      left.localeCompare(right),
    ),
    operations,
    confirmation,
    requiresConfirmation,
  };
  const planHash = sha256(JSON.stringify(stableValue(previewBase)));
  const preview = { ...previewBase, planHash };
  const planBytes = Buffer.byteLength(
    JSON.stringify(stableValue(preview)),
    "utf8",
  );
  if (planBytes > profileBound(options.profile, "finalizationPlanBytes")) {
    throw new Error(
      "Workflow finalization preview exceeds its configured bound",
    );
  }
  if (!HASH_PATTERN.test(planHash))
    throw new Error("Workflow finalization plan hash is invalid");
  return preview;
}

export function sameWorkflowFinalizationPreview(
  left: WorkflowFinalizationPreview,
  right: WorkflowFinalizationPreview,
): boolean {
  return (
    JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right))
  );
}

export function parseWorkflowFinalizationPreview(
  value: unknown,
): WorkflowFinalizationPreview {
  const label = "Workflow finalization preview";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "kind",
      "runId",
      "revision",
      "actionId",
      "transactionId",
      "roots",
      "execution",
      "contentSnapshotHash",
      "verificationReceiptIds",
      "operations",
      "confirmation",
      "requiresConfirmation",
      "planHash",
    ]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_FINALIZATION_SCHEMA_VERSION ||
    value.kind !== "workflow-finalization-preview"
  ) {
    throw new Error(`${label} schema identity is invalid`);
  }
  const transactionId = safeId(value.transactionId, `${label} transactionId`);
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
  if (
    !Array.isArray(value.roots) ||
    value.roots.length === 0 ||
    value.roots.length > 256
  ) {
    throw new Error(`${label}.roots are outside their bound`);
  }
  const roots = value.roots.map((entry, index) =>
    parseFinalizationRoot(entry, index),
  );
  if (new Set(roots.map((root) => root.id)).size !== roots.length) {
    throw new Error(`${label}.roots must have unique ids`);
  }
  if (
    roots.some((left, leftIndex) =>
      roots.some(
        (right, rightIndex) =>
          leftIndex !== rightIndex &&
          (left.path === right.path ||
            isRelativePathWithin(left.path, right.path) ||
            isRelativePathWithin(right.path, left.path)),
      ),
    )
  ) {
    throw new Error(`${label}.roots must not overlap`);
  }
  if (
    !Array.isArray(value.operations) ||
    value.operations.length === 0 ||
    value.operations.length > WORKFLOW_FINALIZATION_MAX_OPERATIONS
  ) {
    throw new Error(`${label} operations are outside their bound`);
  }
  const operations = value.operations.map((entry, index) =>
    parsePlannedOperation(entry, index),
  );
  if (
    new Set(operations.map((operation) => operation.id)).size !==
    operations.length
  ) {
    throw new Error(`${label} operation ids must be unique`);
  }
  for (const operation of operations) {
    const root = roots.find((candidate) => candidate.id === operation.rootId);
    if (!root) throw new Error(`${label} operation root is not declared`);
    const operationPrefix = `${joinRelative(
      root.path,
      `.badger/finalization/${transactionId}`,
    )}/${operation.id}`;
    const expectedStagedPath =
      operation.kind === "write" ? `${operationPrefix}.stage` : null;
    const expectedBackupPath =
      operation.precondition.target.exists &&
      (operation.kind === "write" || operation.kind === "move")
        ? `${operationPrefix}.backup`
        : null;
    const expectedQuarantinePath =
      (operation.kind === "remove" && operation.precondition.target.exists) ||
      (operation.kind === "move" && operation.precondition.source?.exists)
        ? `${operationPrefix}.quarantine`
        : null;
    if (
      operation.stagedPath !== expectedStagedPath ||
      operation.backupPath !== expectedBackupPath ||
      operation.quarantinePath !== expectedQuarantinePath ||
      (operation.kind !== "move" && operation.source !== null) ||
      (operation.kind === "move" && operation.source === null)
    ) {
      throw new Error(`${label} operation coordinates are invalid`);
    }
    const internalPrefix = `${joinRelative(
      root.path,
      `.badger/finalization/${transactionId}`,
    )}/`;
    if (
      (operation.stagedPath !== null &&
        !operation.stagedPath.startsWith(internalPrefix)) ||
      (operation.backupPath !== null &&
        !operation.backupPath.startsWith(internalPrefix))
    ) {
      throw new Error(
        `${label} staging or backup path is not transaction-scoped`,
      );
    }
    for (const [candidate, protectedPath] of [
      [operation.target, true],
      [operation.source, true],
      [operation.stagedPath, false],
      [operation.backupPath, false],
      [operation.quarantinePath, false],
    ] as const) {
      if (
        candidate !== null &&
        ((protectedPath && isProtectedRuntimePath(candidate)) ||
          !isRelativePathWithin(root.path, candidate))
      ) {
        throw new Error(`${label} operation path escapes its approved root`);
      }
    }
  }
  if (typeof value.requiresConfirmation !== "boolean") {
    throw new Error(`${label} requiresConfirmation must be boolean`);
  }
  const preview: WorkflowFinalizationPreview = {
    schemaVersion: WORKFLOW_FINALIZATION_SCHEMA_VERSION,
    kind: "workflow-finalization-preview",
    runId: boundedText(value.runId, `${label} runId`),
    revision: nonNegativeInteger(value.revision, `${label} revision`),
    actionId: parseActionId(value.actionId, `${label} actionId`),
    transactionId,
    roots,
    execution: parseExecutionIdentity(value.execution),
    contentSnapshotHash: nullableHash(
      value.contentSnapshotHash,
      `${label} contentSnapshotHash`,
    ),
    verificationReceiptIds: [...verificationReceiptIds].sort((left, right) =>
      left.localeCompare(right),
    ),
    operations,
    confirmation: normalizeConfirmation(value.confirmation),
    requiresConfirmation: value.requiresConfirmation,
    planHash: boundedHash(value.planHash, `${label} planHash`),
  };
  const { planHash: _planHash, ...withoutHash } = preview;
  const expectedHash = sha256(JSON.stringify(stableValue(withoutHash)));
  if (expectedHash !== preview.planHash)
    throw new Error(`${label} hash is not canonical`);
  return preview;
}

export function validateWorkflowFinalizationPlanDeclaration(
  plan: WorkflowFinalizationPreview,
  definition: WorkflowFinalizationDefinition,
): void {
  const normalized = normalizeWorkflowFinalizationDefinition(definition);
  if (
    !sameStableValue(plan.roots, normalized.roots) ||
    !sameStableValue(plan.confirmation, normalized.confirmation) ||
    !sameStableValue(
      plan.verificationReceiptIds,
      normalized.requiredVerificationReceiptIds ?? [],
    ) ||
    plan.requiresConfirmation !== true ||
    plan.operations.length !== normalized.operations.length
  ) {
    throw new WorkflowFinalizationConflictError(["plan"]);
  }
  for (const [index, operation] of normalized.operations.entries()) {
    const planned = plan.operations[index];
    const target = joinRelative(
      normalized.roots.find((root) => root.id === operation.root)!.path,
      operation.target,
    );
    const source =
      operation.kind === "move"
        ? joinRelative(
            normalized.roots.find((root) => root.id === operation.root)!.path,
            operation.source,
          )
        : null;
    const prefix = `${joinRelative(
      normalized.roots.find((root) => root.id === operation.root)!.path,
      `.badger/finalization/${plan.transactionId}`,
    )}/${operation.id}`;
    const stagedPath = operation.kind === "write" ? `${prefix}.stage` : null;
    const backupPath =
      plan.operations[index].precondition.target.exists &&
      (operation.kind === "write" || operation.kind === "move")
        ? `${prefix}.backup`
        : null;
    const quarantinePath =
      (operation.kind === "remove" &&
        plan.operations[index].precondition.target.exists) ||
      (operation.kind === "move" &&
        plan.operations[index].precondition.source?.exists)
        ? `${prefix}.quarantine`
        : null;
    if (
      !planned ||
      planned.id !== operation.id ||
      planned.kind !== operation.kind ||
      planned.rootId !== operation.root ||
      planned.target !== target ||
      planned.source !== source ||
      planned.stagedPath !== stagedPath ||
      planned.backupPath !== backupPath ||
      planned.quarantinePath !== quarantinePath ||
      planned.requiresConfirmation !== true ||
      (operation.kind === "write" &&
        (planned.contentHash !== sha256(operation.content) ||
          planned.contentBytes !==
            Buffer.byteLength(operation.content, "utf8")))
    ) {
      throw new WorkflowFinalizationConflictError([operation.id]);
    }
  }
}
