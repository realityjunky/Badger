import { inspectProtectedProjectPath } from "../../engine/protected-project-path.js";
import { readOptionalEngineRunText } from "../../engine/protected-run-file.js";
import {
  snapshotIncompleteFinding,
  snapshotStorageFailedFinding,
  snapshotUnstableFinding,
  type WorkflowFinding,
} from "../findings.js";
import { stableValue } from "../../util.js";
import type {
  WorkflowContentSnapshotEntry,
  WorkflowContentSnapshotFallback,
  WorkflowContentSnapshotFallbackReason,
  WorkflowContentSnapshotLimits,
  WorkflowContentSnapshotManifest,
  WorkflowContentSnapshotOmission,
  WorkflowContentSnapshotOmissionOverflow,
  WorkflowContentSnapshotProvider,
  WorkflowContentSnapshotReference,
  WorkflowGitSnapshotEvidence,
  WorkflowGitSnapshotMetadata,
  WorkflowGitSnapshotSelection,
  WorkflowGitSnapshotSelectionStream,
  WorkflowPhysicalSnapshotSelection,
  WorkflowPhysicalSnapshotSelectionStream,
} from "../../types.js";

import {
  canonicalHash,
  canonicalJson,
  hashValue,
  nonNegativeInteger,
  relativePath,
} from "./paths.js";
import {
  WORKFLOW_CONTENT_SNAPSHOT_DEFAULT_LIMITS,
  WORKFLOW_CONTENT_SNAPSHOT_DIRECTORY,
  WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
  WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION,
  WorkflowContentSnapshotError,
  normalizedLimits,
  parseWorkflowContentSnapshotPolicy,
} from "./policy.js";
import {
  GIT_OBJECT_HASH_PATTERN,
  GIT_PROVIDER,
  HASH_PATTERN,
  ISO_TIMESTAMP_PATTERN,
  MAX_GIT_DIAGNOSTICS,
  MAX_GIT_DIAGNOSTIC_BYTES,
  MAX_GIT_OUTPUT_BYTES,
  MAX_SELECTION_BYTES,
  MAX_SNAPSHOT_DURATION_MS,
  MAX_SNAPSHOT_VISITED_NODES,
  PHYSICAL_PROVIDER,
  SNAPSHOT_CAPTURE_KEYS,
  SNAPSHOT_ENTRY_KEYS,
  SNAPSHOT_FALLBACK_KEYS,
  SNAPSHOT_GIT_EVIDENCE_KEYS,
  SNAPSHOT_GIT_METADATA_KEYS,
  SNAPSHOT_GIT_SELECTION_STREAM_KEYS,
  SNAPSHOT_LIMIT_KEYS,
  SNAPSHOT_MANIFEST_KEYS,
  SNAPSHOT_OMISSION_KEYS,
  SNAPSHOT_OVERFLOW_KEYS,
  SNAPSHOT_SELECTION_KEYS,
  SNAPSHOT_SELECTION_STREAM_KEYS,
  WORKFLOW_CONTENT_SNAPSHOT_HASH_TAG,
  assertKnownFields,
  isRecord,
  sameGitSelectionStream,
  sameSelectionStream,
  snapshotIdentityOmissionKey,
  snapshotOmissionSortKey,
} from "./shared.js";

function parseSelectionStream(
  value: unknown,
  label: string,
): WorkflowPhysicalSnapshotSelectionStream {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_SELECTION_STREAM_KEYS, label);
  const recordCount = nonNegativeInteger(
    value.recordCount,
    `${label}.recordCount`,
  );
  const storedRecordCount = nonNegativeInteger(
    value.storedRecordCount,
    `${label}.storedRecordCount`,
  );
  const visitedNodeCount = nonNegativeInteger(
    value.visitedNodeCount,
    `${label}.visitedNodeCount`,
  );
  const encodedBytes = nonNegativeInteger(
    value.encodedBytes,
    `${label}.encodedBytes`,
  );
  if (
    visitedNodeCount > MAX_SNAPSHOT_VISITED_NODES ||
    recordCount > MAX_SNAPSHOT_VISITED_NODES ||
    encodedBytes > MAX_SELECTION_BYTES
  ) {
    throw new Error(`${label} exceeds its enumeration bounds`);
  }
  const stream = {
    hash: hashValue(value.hash, `${label}.hash`),
    visitedNodeCount,
    recordCount,
    storedRecordCount,
    encodedBytes,
    overflow: value.overflow,
    unstable: value.unstable,
  };
  if (
    typeof stream.overflow !== "boolean" ||
    typeof stream.unstable !== "boolean"
  ) {
    throw new Error(`${label} flags are invalid`);
  }
  if (
    storedRecordCount > recordCount ||
    (!stream.overflow && storedRecordCount !== recordCount)
  ) {
    throw new Error(`${label} record counts are inconsistent`);
  }
  return {
    ...stream,
    overflow: stream.overflow,
    unstable: stream.unstable,
  };
}

function parsePhysicalSelection(
  value: unknown,
): WorkflowPhysicalSnapshotSelection {
  if (!isRecord(value)) {
    throw new Error("Workflow physical snapshot selection must be an object");
  }
  assertKnownFields(
    value,
    SNAPSHOT_SELECTION_KEYS,
    "Workflow physical snapshot selection",
  );
  if (
    value.schemaVersion !== WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION
  ) {
    throw new Error("Unsupported Workflow physical snapshot selection schema");
  }
  if (
    value.status !== "overflow" &&
    value.status !== "changed" &&
    value.status !== "overflow-and-changed"
  ) {
    throw new Error("Workflow physical snapshot selection status is invalid");
  }
  const before = parseSelectionStream(
    value.before,
    "Workflow physical snapshot selection before",
  );
  const after = parseSelectionStream(
    value.after,
    "Workflow physical snapshot selection after",
  );
  const hasOverflow = before.overflow || after.overflow;
  const changed =
    before.unstable || after.unstable || !sameSelectionStream(before, after);
  const expectedStatus =
    hasOverflow && changed
      ? "overflow-and-changed"
      : hasOverflow
        ? "overflow"
        : "changed";
  if (value.status !== expectedStatus) {
    throw new Error(
      "Workflow physical snapshot selection status is inconsistent",
    );
  }
  return {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION,
    status: expectedStatus,
    before,
    after,
  };
}

function parseGitSelectionStream(
  value: unknown,
  label: string,
): WorkflowGitSnapshotSelectionStream {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_GIT_SELECTION_STREAM_KEYS, label);
  const base = parseSelectionStream(
    Object.fromEntries(
      [...SNAPSHOT_SELECTION_STREAM_KEYS].map((key) => [key, value[key]]),
    ),
    label,
  );
  const outputBytes = nonNegativeInteger(
    value.outputBytes,
    `${label}.outputBytes`,
  );
  const durationMs = nonNegativeInteger(
    value.durationMs,
    `${label}.durationMs`,
  );
  if (outputBytes > MAX_GIT_OUTPUT_BYTES) {
    throw new Error(`${label}.outputBytes exceeds its bound`);
  }
  if (durationMs > MAX_SNAPSHOT_DURATION_MS) {
    throw new Error(`${label}.durationMs exceeds its bound`);
  }
  for (const key of ["indexHash", "workingTreeHash"] as const) {
    const hash = value[key];
    if (
      hash !== null &&
      (typeof hash !== "string" || !HASH_PATTERN.test(hash))
    ) {
      throw new Error(`${label}.${key} is invalid`);
    }
  }
  return {
    ...base,
    indexHash: value.indexHash as string | null,
    workingTreeHash: value.workingTreeHash as string | null,
    outputBytes,
    durationMs,
  };
}

function parseGitSelection(value: unknown): WorkflowGitSnapshotSelection {
  if (!isRecord(value)) {
    throw new Error("Workflow Git snapshot selection must be an object");
  }
  assertKnownFields(
    value,
    SNAPSHOT_SELECTION_KEYS,
    "Workflow Git snapshot selection",
  );
  if (
    value.schemaVersion !== WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION
  ) {
    throw new Error("Unsupported Workflow Git snapshot selection schema");
  }
  if (
    value.status !== "stable" &&
    value.status !== "overflow" &&
    value.status !== "changed" &&
    value.status !== "overflow-and-changed"
  ) {
    throw new Error("Workflow Git snapshot selection status is invalid");
  }
  const before = parseGitSelectionStream(
    value.before,
    "Workflow Git snapshot selection before",
  );
  const after = parseGitSelectionStream(
    value.after,
    "Workflow Git snapshot selection after",
  );
  const hasOverflow = before.overflow || after.overflow;
  const changed =
    before.unstable || after.unstable || !sameGitSelectionStream(before, after);
  const expectedStatus =
    hasOverflow && changed
      ? "overflow-and-changed"
      : hasOverflow
        ? "overflow"
        : changed
          ? "changed"
          : "stable";
  if (value.status !== expectedStatus) {
    throw new Error("Workflow Git snapshot selection status is inconsistent");
  }
  return {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION,
    status: expectedStatus,
    before,
    after,
  };
}

function parseGitMetadata(
  value: unknown,
  label: string,
): WorkflowGitSnapshotMetadata {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_GIT_METADATA_KEYS, label);
  for (const [key, pattern] of [
    ["head", GIT_OBJECT_HASH_PATTERN],
    ["index", HASH_PATTERN],
    ["workingTree", HASH_PATTERN],
  ] as const) {
    const entry = value[key];
    if (entry !== null && (typeof entry !== "string" || !pattern.test(entry))) {
      throw new Error(`${label}.${key} is invalid`);
    }
  }
  return {
    head: value.head as string | null,
    index: value.index as string | null,
    workingTree: value.workingTree as string | null,
  };
}

function parseGitEvidence(value: unknown): WorkflowGitSnapshotEvidence {
  const label = "Workflow Git snapshot evidence";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_GIT_EVIDENCE_KEYS, label);
  if (
    value.schemaVersion !== WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION ||
    (value.status !== "available" &&
      value.status !== "unavailable" &&
      value.status !== "error" &&
      value.status !== "nested-repository")
  ) {
    throw new Error(`${label} identity is invalid`);
  }
  if (
    !Array.isArray(value.diagnostics) ||
    value.diagnostics.length > MAX_GIT_DIAGNOSTICS
  ) {
    throw new Error(`${label}.diagnostics is invalid`);
  }
  const diagnostics = value.diagnostics.map((diagnostic, index) => {
    if (
      typeof diagnostic !== "string" ||
      diagnostic.length === 0 ||
      diagnostic.includes("\u0000") ||
      Buffer.byteLength(diagnostic, "utf8") > MAX_GIT_DIAGNOSTIC_BYTES
    ) {
      throw new Error(`${label}.diagnostics[${index}] is invalid`);
    }
    return diagnostic;
  });
  return {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
    status: value.status,
    before: parseGitMetadata(value.before, `${label}.before`),
    after: parseGitMetadata(value.after, `${label}.after`),
    diagnostics,
  };
}

function parseSnapshotFallback(
  value: unknown,
): WorkflowContentSnapshotFallback {
  const label = "Workflow content snapshot fallback";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_FALLBACK_KEYS, label);
  const reasons = new Set<WorkflowContentSnapshotFallbackReason>([
    "git-metadata-unavailable",
    "git-provider-error",
    "git-nested-repository",
  ]);
  if (
    value.from !== GIT_PROVIDER ||
    value.to !== PHYSICAL_PROVIDER ||
    typeof value.reason !== "string" ||
    !reasons.has(value.reason as WorkflowContentSnapshotFallbackReason)
  ) {
    throw new Error(`${label} identity is invalid`);
  }
  return {
    from: GIT_PROVIDER,
    to: PHYSICAL_PROVIDER,
    reason: value.reason as WorkflowContentSnapshotFallbackReason,
  };
}

function parseEntry(
  value: unknown,
  index: number,
): WorkflowContentSnapshotEntry {
  const label = `Workflow content snapshot entry ${index}`;
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_ENTRY_KEYS, label);
  const entryPath = relativePath(value.path as string, `${label}.path`);
  if (value.type !== "file") throw new Error(`${label}.type is invalid`);
  return {
    path: entryPath,
    hash: hashValue(value.hash, `${label}.hash`),
    size: nonNegativeInteger(value.size, `${label}.size`),
    type: "file",
  };
}

const OMISSION_REASONS = new Set<WorkflowContentSnapshotOmission["reason"]>([
  "file-size",
  "file-count",
  "total-size",
  "manifest-size",
  "changed-during-read",
  "unreadable",
  "non-regular",
  "duration",
  "physical-enumeration-limit",
  "physical-selection-changed",
  "deleted",
  "git-enumeration-limit",
  "git-selection-changed",
  "git-metadata-unavailable",
  "git-provider-error",
  "git-nested-repository",
]);

function parseOmission(
  value: unknown,
  index: number,
): WorkflowContentSnapshotOmission {
  const label = `Workflow content snapshot omission ${index}`;
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_OMISSION_KEYS, label);
  if (
    (value.type !== "file" &&
      value.type !== "directory" &&
      value.type !== "other") ||
    typeof value.reason !== "string" ||
    !OMISSION_REASONS.has(
      value.reason as WorkflowContentSnapshotOmission["reason"],
    )
  ) {
    throw new Error(`${label} fields are invalid`);
  }
  return {
    path: relativePath(value.path as string, `${label}.path`, true),
    size:
      value.size === null
        ? null
        : nonNegativeInteger(value.size, `${label}.size`),
    type: value.type,
    reason: value.reason as WorkflowContentSnapshotOmission["reason"],
  };
}

function parseOverflow(
  value: unknown,
): WorkflowContentSnapshotOmissionOverflow {
  const label = "Workflow content snapshot omission overflow";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_OVERFLOW_KEYS, label);
  const hash = hashValue(value.hash, `${label}.hash`);
  if (value.ref !== `workflow-snapshot://omitted-overflow/${hash}`) {
    throw new Error(`${label}.ref is invalid`);
  }
  const count = nonNegativeInteger(value.count, `${label}.count`);
  if (count < 1) throw new Error(`${label}.count must be positive`);
  return {
    ref: value.ref,
    hash,
    count,
  };
}

function sameLimits(
  left: WorkflowContentSnapshotLimits,
  right: WorkflowContentSnapshotLimits,
): boolean {
  return (
    JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right))
  );
}

export function parseWorkflowContentSnapshotManifest(
  value: unknown,
): WorkflowContentSnapshotManifest {
  const label = "Workflow content snapshot manifest";
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(value, SNAPSHOT_MANIFEST_KEYS, label);
  if (
    value.schemaVersion !== WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION ||
    value.kind !== "workflow-content-snapshot" ||
    value.origin !== "explicit"
  ) {
    throw new Error(`${label} schema identity is invalid`);
  }
  if (!isRecord(value.capture))
    throw new Error(`${label}.capture must be an object`);
  assertKnownFields(value.capture, SNAPSHOT_CAPTURE_KEYS, `${label}.capture`);
  if (
    value.capture.provider !== PHYSICAL_PROVIDER &&
    value.capture.provider !== GIT_PROVIDER
  ) {
    throw new Error(`${label}.capture.provider is invalid`);
  }
  const requestedProvider =
    value.capture.requestedProvider === undefined
      ? undefined
      : value.capture.requestedProvider;
  if (
    requestedProvider !== undefined &&
    requestedProvider !== PHYSICAL_PROVIDER &&
    requestedProvider !== GIT_PROVIDER
  ) {
    throw new Error(`${label}.capture.requestedProvider is invalid`);
  }
  const fallback =
    value.capture.fallback === undefined
      ? undefined
      : parseSnapshotFallback(value.capture.fallback);
  const physicalSelection =
    value.capture.physicalSelection === undefined
      ? undefined
      : parsePhysicalSelection(value.capture.physicalSelection);
  const gitSelection =
    value.capture.gitSelection === undefined
      ? undefined
      : parseGitSelection(value.capture.gitSelection);
  const gitEvidence =
    value.capture.gitEvidence === undefined
      ? undefined
      : parseGitEvidence(value.capture.gitEvidence);
  if (
    typeof value.createdAt !== "string" ||
    !ISO_TIMESTAMP_PATTERN.test(value.createdAt) ||
    Number.isNaN(Date.parse(value.createdAt))
  ) {
    throw new Error(`${label}.createdAt is invalid`);
  }
  if (typeof value.complete !== "boolean") {
    throw new Error(`${label}.complete is invalid`);
  }
  const policy = parseWorkflowContentSnapshotPolicy(value.policy);
  if (fallback === undefined) {
    if (value.capture.provider !== policy.provider) {
      throw new Error(`${label}.capture provider does not match policy`);
    }
    if (
      requestedProvider !== undefined &&
      requestedProvider !== policy.provider
    ) {
      throw new Error(`${label}.capture requested provider is inconsistent`);
    }
  } else if (
    policy.provider !== GIT_PROVIDER ||
    value.capture.provider !== PHYSICAL_PROVIDER ||
    requestedProvider !== GIT_PROVIDER
  ) {
    throw new Error(`${label}.capture fallback is inconsistent`);
  }
  if (fallback !== undefined && gitEvidence === undefined) {
    throw new Error(`${label}.capture fallback evidence is missing`);
  }
  if (fallback !== undefined) {
    const expectedStatus =
      fallback.reason === "git-metadata-unavailable"
        ? "unavailable"
        : fallback.reason === "git-nested-repository"
          ? "nested-repository"
          : "error";
    if (gitEvidence?.status !== expectedStatus) {
      throw new Error(`${label}.capture fallback evidence is inconsistent`);
    }
  }
  if (
    value.capture.provider === GIT_PROVIDER &&
    (gitEvidence === undefined || gitSelection === undefined)
  ) {
    throw new Error(`${label}.capture Git evidence is missing`);
  }
  if (
    value.capture.provider === GIT_PROVIDER &&
    gitEvidence !== undefined &&
    gitEvidence.status !== "available" &&
    value.complete
  ) {
    throw new Error(`${label}.complete is inconsistent with Git evidence`);
  }
  if (value.capture.provider !== GIT_PROVIDER && gitSelection !== undefined) {
    throw new Error(`${label}.capture Git selection is inconsistent`);
  }
  if (
    value.capture.provider === GIT_PROVIDER &&
    physicalSelection !== undefined
  ) {
    throw new Error(`${label}.capture physical selection is inconsistent`);
  }
  if (
    fallback === undefined &&
    value.capture.provider === PHYSICAL_PROVIDER &&
    gitEvidence !== undefined
  ) {
    throw new Error(`${label}.capture Git evidence is inconsistent`);
  }
  if (!isRecord(value.limits))
    throw new Error(`${label}.limits must be an object`);
  assertKnownFields(value.limits, SNAPSHOT_LIMIT_KEYS, `${label}.limits`);
  const limits = normalizedLimits(
    value.limits as Partial<WorkflowContentSnapshotLimits>,
  );
  if (!sameLimits(limits, policy.limits)) {
    throw new Error(`${label}.limits does not match policy`);
  }
  if (!Array.isArray(value.entries) || !Array.isArray(value.omitted)) {
    throw new Error(`${label}.entries and omissions must be arrays`);
  }
  const entries = value.entries.map(parseEntry);
  const omitted = value.omitted.map(parseOmission);
  const gitOmissionReasons = new Set([
    "deleted",
    "git-enumeration-limit",
    "git-selection-changed",
    "git-metadata-unavailable",
    "git-provider-error",
    "git-nested-repository",
  ]);
  if (
    omitted.some((omission) => gitOmissionReasons.has(omission.reason)) &&
    value.capture.provider !== GIT_PROVIDER
  ) {
    throw new Error(`${label} Git omissions require the Git provider`);
  }
  const omissionKeys = new Set<string>();
  for (const omission of omitted) {
    const key = snapshotIdentityOmissionKey(omission);
    if (omissionKeys.has(key)) {
      throw new Error(`${label}.omitted contains duplicate entries`);
    }
    omissionKeys.add(key);
  }
  if (
    entries.some(
      (entry, index) =>
        index > 0 &&
        entries[index - 1]!.path.localeCompare(entry.path, "en") >= 0,
    ) ||
    new Set(entries.map((entry) => entry.path)).size !== entries.length
  ) {
    throw new Error(`${label}.entries are not canonical`);
  }
  if (
    omitted.some(
      (omission, index) =>
        index > 0 &&
        snapshotOmissionSortKey(omitted[index - 1]!).localeCompare(
          snapshotOmissionSortKey(omission),
          "en",
        ) > 0,
    )
  ) {
    throw new Error(`${label}.omitted is not canonical`);
  }
  const omittedCount = nonNegativeInteger(
    value.omittedCount,
    `${label}.omittedCount`,
  );
  const omissionOverflow =
    value.omissionOverflow === undefined
      ? undefined
      : parseOverflow(value.omissionOverflow);
  const overflowCount = omittedCount - omitted.length;
  if (
    omitted.length > limits.maxOmissionEntries ||
    overflowCount < 0 ||
    (overflowCount === 0 && omissionOverflow !== undefined) ||
    (overflowCount > 0 && omissionOverflow?.count !== overflowCount)
  ) {
    throw new Error(`${label}.omissionOverflow is inconsistent`);
  }
  if (entries.length > limits.maxFiles) {
    throw new Error(`${label} exceeds its file-count limit`);
  }
  if (
    entries.some((entry) => entry.size > limits.maxFileBytes) ||
    entries.reduce((total, entry) => total + entry.size, 0) >
      limits.maxTotalBytes
  ) {
    throw new Error(`${label} exceeds its byte limits`);
  }
  if (value.complete !== (omittedCount === 0)) {
    throw new Error(`${label}.complete is inconsistent`);
  }
  const physicalEnumerationOmission = omitted.filter(
    (omission) => omission.reason === "physical-enumeration-limit",
  );
  const physicalChangedOmission = omitted.filter(
    (omission) => omission.reason === "physical-selection-changed",
  );
  const gitEnumerationOmission = omitted.filter(
    (omission) => omission.reason === "git-enumeration-limit",
  );
  const gitChangedOmission = omitted.filter(
    (omission) => omission.reason === "git-selection-changed",
  );
  for (const omission of [
    ...physicalEnumerationOmission,
    ...physicalChangedOmission,
  ]) {
    if (
      omission.path !== "." ||
      omission.type !== "directory" ||
      omission.size !== null
    ) {
      throw new Error(`${label} physical selection omissions are invalid`);
    }
  }
  if (
    physicalEnumerationOmission.length > 1 ||
    physicalChangedOmission.length > 1
  ) {
    throw new Error(`${label} physical selection omissions are duplicated`);
  }
  if (
    physicalSelection === undefined &&
    (physicalEnumerationOmission.length > 0 ||
      physicalChangedOmission.length > 0)
  ) {
    throw new Error(`${label} physical selection evidence is missing`);
  }
  if (physicalSelection !== undefined) {
    const hasOverflow =
      physicalSelection.status === "overflow" ||
      physicalSelection.status === "overflow-and-changed";
    const hasChanged =
      physicalSelection.status === "changed" ||
      physicalSelection.status === "overflow-and-changed";
    if (
      hasOverflow !== (physicalEnumerationOmission.length === 1) ||
      hasChanged !== (physicalChangedOmission.length === 1)
    ) {
      throw new Error(`${label} physical selection evidence is inconsistent`);
    }
    for (const stream of [physicalSelection.before, physicalSelection.after]) {
      if (stream.visitedNodeCount > limits.maxVisitedNodes) {
        throw new Error(`${label} physical selection exceeds its bounds`);
      }
    }
  }
  for (const omission of [...gitEnumerationOmission, ...gitChangedOmission]) {
    if (
      omission.path !== "." ||
      omission.type !== "directory" ||
      omission.size !== null
    ) {
      throw new Error(`${label} Git selection omissions are invalid`);
    }
  }
  if (gitEnumerationOmission.length > 1 || gitChangedOmission.length > 1) {
    throw new Error(`${label} Git selection omissions are duplicated`);
  }
  if (
    gitSelection === undefined &&
    (gitEnumerationOmission.length > 0 || gitChangedOmission.length > 0)
  ) {
    throw new Error(`${label} Git selection evidence is missing`);
  }
  if (gitSelection !== undefined) {
    const hasOverflow =
      gitSelection.status === "overflow" ||
      gitSelection.status === "overflow-and-changed";
    const hasChanged =
      gitSelection.status === "changed" ||
      gitSelection.status === "overflow-and-changed";
    if (
      hasOverflow !== (gitEnumerationOmission.length === 1) ||
      hasChanged !== (gitChangedOmission.length === 1)
    ) {
      throw new Error(`${label} Git selection evidence is inconsistent`);
    }
    for (const stream of [gitSelection.before, gitSelection.after]) {
      if (
        stream.visitedNodeCount > limits.maxVisitedNodes ||
        stream.durationMs > limits.maxDurationMs
      ) {
        throw new Error(`${label} Git selection exceeds its bounds`);
      }
    }
    if (gitEvidence !== undefined) {
      if (
        gitSelection.before.indexHash !== gitEvidence.before.index ||
        gitSelection.before.workingTreeHash !==
          gitEvidence.before.workingTree ||
        gitSelection.after.indexHash !== gitEvidence.after.index ||
        gitSelection.after.workingTreeHash !== gitEvidence.after.workingTree
      ) {
        throw new Error(`${label} Git selection metadata is inconsistent`);
      }
    }
  }
  if (
    Buffer.byteLength(
      canonicalJson({
        schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
        kind: "workflow-content-snapshot",
        origin: "explicit",
        capture: {
          provider: value.capture.provider as WorkflowContentSnapshotProvider,
          ...(requestedProvider ? { requestedProvider } : {}),
          ...(fallback ? { fallback } : {}),
          ...(physicalSelection ? { physicalSelection } : {}),
          ...(gitSelection ? { gitSelection } : {}),
          ...(gitEvidence ? { gitEvidence } : {}),
        },
        createdAt: value.createdAt,
        complete: value.complete,
        policy,
        limits,
        entries,
        omitted,
        omittedCount,
        ...(omissionOverflow ? { omissionOverflow } : {}),
      }),
      "utf8",
    ) > limits.maxManifestBytes
  ) {
    throw new Error(`${label} exceeds its manifest byte limit`);
  }
  return {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
    kind: "workflow-content-snapshot",
    origin: "explicit",
    capture: {
      provider: value.capture.provider as WorkflowContentSnapshotProvider,
      ...(requestedProvider ? { requestedProvider } : {}),
      ...(fallback ? { fallback } : {}),
      ...(physicalSelection ? { physicalSelection } : {}),
      ...(gitSelection ? { gitSelection } : {}),
      ...(gitEvidence ? { gitEvidence } : {}),
    },
    createdAt: value.createdAt,
    complete: value.complete,
    policy,
    limits,
    entries,
    omitted,
    omittedCount,
    ...(omissionOverflow ? { omissionOverflow } : {}),
  };
}

function snapshotIdentityProjection(
  manifest: WorkflowContentSnapshotManifest,
): Record<string, unknown> {
  const policy = {
    schemaVersion: manifest.policy.schemaVersion,
    ...(manifest.policy.fallback ? { fallback: manifest.policy.fallback } : {}),
    include: manifest.policy.include,
    exclude: manifest.policy.exclude,
    limits: manifest.policy.limits,
  };
  return {
    schemaVersion: manifest.schemaVersion,
    kind: manifest.kind,
    origin: manifest.origin,
    ...(manifest.capture.fallback
      ? { fallback: manifest.capture.fallback }
      : {}),
    complete: manifest.complete,
    policy,
    limits: manifest.limits,
    entries: manifest.entries,
    omitted: manifest.omitted,
    omittedCount: manifest.omittedCount,
    ...(manifest.omissionOverflow
      ? { omissionOverflow: manifest.omissionOverflow }
      : {}),
  };
}

export function hashWorkflowContentSnapshot(
  value: WorkflowContentSnapshotManifest,
): string {
  const manifest = parseWorkflowContentSnapshotManifest(value);
  return canonicalHash(
    snapshotIdentityProjection(manifest),
    WORKFLOW_CONTENT_SNAPSHOT_HASH_TAG,
  );
}

function hashLegacyPhysicalWorkflowContentSnapshot(
  value: WorkflowContentSnapshotManifest,
): string {
  return canonicalHash(
    {
      schemaVersion: value.schemaVersion,
      kind: value.kind,
      origin: value.origin,
      capture: value.capture,
      complete: value.complete,
      policy: value.policy,
      limits: value.limits,
      entries: value.entries,
      omitted: value.omitted,
      omittedCount: value.omittedCount,
      ...(value.omissionOverflow
        ? { omissionOverflow: value.omissionOverflow }
        : {}),
    },
    WORKFLOW_CONTENT_SNAPSHOT_HASH_TAG,
  );
}

function snapshotPathForHash(hash: string): string {
  return `${WORKFLOW_CONTENT_SNAPSHOT_DIRECTORY}/${hash}.json`;
}

export function parseWorkflowContentSnapshotReference(
  value: unknown,
  label = "Workflow content snapshot reference",
): WorkflowContentSnapshotReference {
  if (!isRecord(value)) throw new Error(`${label} must be an object`);
  assertKnownFields(
    value,
    new Set(["schemaVersion", "kind", "hash", "path", "provider", "complete"]),
    label,
  );
  const hash = hashValue(value.hash, `${label}.hash`);
  if (
    value.schemaVersion !== WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION ||
    value.kind !== "workflow-content-snapshot-reference" ||
    value.path !== snapshotPathForHash(hash) ||
    (value.provider !== PHYSICAL_PROVIDER && value.provider !== GIT_PROVIDER) ||
    typeof value.complete !== "boolean"
  ) {
    throw new Error(`${label} identity is invalid`);
  }
  return {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
    kind: "workflow-content-snapshot-reference",
    hash,
    path: snapshotPathForHash(hash),
    provider: value.provider as WorkflowContentSnapshotProvider,
    complete: value.complete,
  };
}

export function referenceFor(
  manifest: WorkflowContentSnapshotManifest,
): WorkflowContentSnapshotReference {
  const hash = hashWorkflowContentSnapshot(manifest);
  return {
    schemaVersion: 1,
    kind: "workflow-content-snapshot-reference",
    hash,
    path: snapshotPathForHash(hash),
    provider: manifest.capture.provider,
    complete: manifest.complete,
  };
}

function snapshotIdentityPath(value: string): string {
  if (!HASH_PATTERN.test(value))
    throw new Error("Workflow snapshot hash is invalid");
  return snapshotPathForHash(value);
}

export function workflowContentSnapshotFindings(
  value: WorkflowContentSnapshotManifest,
): WorkflowFinding[] {
  const manifest = parseWorkflowContentSnapshotManifest(value);
  const unstable = manifest.omitted.some((omission) =>
    [
      "changed-during-read",
      "duration",
      "physical-selection-changed",
      "git-selection-changed",
    ].includes(omission.reason),
  );
  const findings: WorkflowFinding[] = [];
  if (unstable) {
    findings.push(
      snapshotUnstableFinding(
        "Workflow content snapshot selection or content changed during capture.",
      ),
    );
  }
  if (!manifest.complete) {
    findings.push(
      snapshotIncompleteFinding(
        "Workflow content snapshot is incomplete and cannot satisfy a complete-scope requirement.",
      ),
    );
  }
  return findings;
}

export async function readWorkflowContentSnapshot(
  runRoot: string,
  hash: string,
  maxBytes = WORKFLOW_CONTENT_SNAPSHOT_DEFAULT_LIMITS.maxManifestBytes,
): Promise<WorkflowContentSnapshotManifest | null> {
  const relative = snapshotIdentityPath(hash);
  try {
    const inspection = await inspectProtectedProjectPath(runRoot, relative, {
      label: "Workflow content snapshot",
      expected: "file",
    });
    if (!inspection.exists) return null;
    const content = await readOptionalEngineRunText(
      runRoot,
      relative,
      maxBytes,
      "Workflow content snapshot",
    );
    if (content === null) return null;
    const manifest = parseWorkflowContentSnapshotManifest(
      JSON.parse(content) as unknown,
    );
    const currentHash = hashWorkflowContentSnapshot(manifest);
    const legacyPhysicalHash =
      manifest.capture.provider === PHYSICAL_PROVIDER
        ? hashLegacyPhysicalWorkflowContentSnapshot(manifest)
        : null;
    if (currentHash !== hash && legacyPhysicalHash !== hash) {
      throw new Error(
        "Workflow content snapshot identity does not match its path",
      );
    }
    return manifest;
  } catch (error) {
    if (error instanceof WorkflowContentSnapshotError) throw error;
    throw new WorkflowContentSnapshotError(
      snapshotStorageFailedFinding(
        "Workflow content snapshot evidence could not be read.",
        WORKFLOW_CONTENT_SNAPSHOT_DIRECTORY,
      ),
      { cause: error },
    );
  }
}
