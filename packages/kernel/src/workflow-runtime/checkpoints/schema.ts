import { normalizeWorkflowRelativePath } from "../../engine/project-config.js";
import type {
  EngineAction,
  RunState,
  RuntimeIdentity,
  TrajectoryEvent,
} from "../../engine/types.js";
import type { SkillPackage } from "../../skill-runtime/types.js";
import { sha256, stableValue } from "../../util.js";
import {
  isRecord,
  parseExecutionIdentity,
  type WorkflowCheckpointArtifactVersionReference,
  type WorkflowCheckpointMaterialIdentity,
  type WorkflowCheckpointMaterialReference,
} from "./shared.js";

export type {
  WorkflowCheckpointArtifactVersionReference,
  WorkflowCheckpointMaterialIdentity,
  WorkflowCheckpointMaterialReference,
} from "./shared.js";

export const WORKFLOW_CHECKPOINT_DIRECTORY = ".badger/checkpoints";
export const WORKFLOW_CHECKPOINT_INDEX_PATH = ".badger/checkpoints/index.json";
export const WORKFLOW_CHECKPOINT_MANIFEST_DIRECTORY =
  ".badger/checkpoints/manifests";
export const WORKFLOW_CHECKPOINT_RECORD_DIRECTORY =
  ".badger/checkpoints/records";
export const WORKFLOW_CHECKPOINT_CONTENT_DIRECTORY =
  ".badger/checkpoints/content";
export const WORKFLOW_CHECKPOINT_RECOVERY_JOURNAL_PATH =
  ".badger/checkpoint-recovery-journal.json";
export const WORKFLOW_CHECKPOINT_SCHEMA_VERSION = 1 as const;
export const WORKFLOW_CHECKPOINT_RECOVERY_SCHEMA_VERSION = 1 as const;

export const STATE_PATH = ".badger/run-state.json";
export const PENDING_PATH = ".badger/pending-action.json";
export const ARTIFACTS_PATH = ".badger/artifacts.json";
export const CONTEXT_PATH = ".badger/context.md";
export const TRAJECTORY_PATH = ".badger/trajectory.jsonl";
export const TRANSITION_JOURNAL_PATH = ".badger/transition-journal.json";

const HASH_PATTERN = /^[a-f0-9]{64}$/u;
const MAX_IDENTIFIER_LENGTH = 256;
const MAX_CHECKPOINT_ENTRIES = 256;
const MAX_RECOVERY_RECORDS = 8;
const TRAJECTORY_EVENT_TYPES = new Set<TrajectoryEvent["type"]>([
  "run_started",
  "action_proposed",
  "action_completed",
  "eval_completed",
  "checkpoint",
  "state_migrated",
  "state_transitioned",
  "command_check_recorded",
  "recovery_reconciled",
]);

export interface WorkflowCheckpointPendingActionIdentity extends WorkflowCheckpointMaterialIdentity {
  id: string;
}

export interface WorkflowCheckpointTrajectoryIdentity extends WorkflowCheckpointMaterialIdentity {
  offset: number;
  prefixSha256: string;
}

export interface WorkflowCheckpointManifest {
  schemaVersion: typeof WORKFLOW_CHECKPOINT_SCHEMA_VERSION;
  kind: "workflow-checkpoint-manifest";
  manifestHash: string;
  runId: string;
  revision: number;
  execution: RuntimeIdentity;
  pendingAction: WorkflowCheckpointPendingActionIdentity | null;
  nodeId: string | null;
  cycleId: string | null;
  attemptId: string | null;
  state: WorkflowCheckpointMaterialIdentity;
  context: WorkflowCheckpointMaterialIdentity;
  artifacts: WorkflowCheckpointMaterialIdentity;
  trajectory: WorkflowCheckpointTrajectoryIdentity;
  artifactVersions: WorkflowCheckpointArtifactVersionReference[];
  createdAt: string;
}

export interface WorkflowCheckpointRecord {
  schemaVersion: typeof WORKFLOW_CHECKPOINT_SCHEMA_VERSION;
  kind: "workflow-checkpoint-record";
  recordHash: string;
  runId: string;
  revision: number;
  manifestHash: string;
  state: WorkflowCheckpointMaterialReference;
  pendingAction: WorkflowCheckpointMaterialReference;
  context: WorkflowCheckpointMaterialReference;
  artifacts: WorkflowCheckpointMaterialReference;
  trajectory: WorkflowCheckpointMaterialReference;
}

export interface WorkflowCheckpointIndexEntry {
  recordHash: string;
  manifestHash: string;
  revision: number;
}

export interface WorkflowCheckpointIndex {
  schemaVersion: typeof WORKFLOW_CHECKPOINT_SCHEMA_VERSION;
  kind: "workflow-checkpoint-index";
  runId: string;
  records: WorkflowCheckpointIndexEntry[];
}

export interface WorkflowCheckpointVerification {
  entry: WorkflowCheckpointIndexEntry;
  manifest: WorkflowCheckpointManifest;
  record: WorkflowCheckpointRecord;
  state: RunState;
  pending: EngineAction | null;
  identity: RuntimeIdentity;
  package: SkillPackage;
  contents: {
    state: string;
    pendingAction: string | null;
    context: string | null;
    artifacts: string | null;
    trajectory: string;
  };
}

export interface WorkflowCheckpointInspection {
  entry: WorkflowCheckpointIndexEntry;
  verification?: WorkflowCheckpointVerification;
  error?: string;
}

export interface WorkflowCheckpointRecoveryJournalRecord {
  path: string;
  previous: WorkflowCheckpointMaterialIdentity;
  intended: WorkflowCheckpointMaterialIdentity;
  contentPath: string | null;
}

export interface WorkflowCheckpointRecoveryJournal {
  schemaVersion: typeof WORKFLOW_CHECKPOINT_RECOVERY_SCHEMA_VERSION;
  kind: "workflow-checkpoint-recovery-journal";
  status: "prepared" | "committed";
  journalId: string;
  runId: string;
  execution: RuntimeIdentity;
  checkpointRecordHash: string;
  records: WorkflowCheckpointRecoveryJournalRecord[];
  recoveryEvent: TrajectoryEvent;
  createdAt: string;
  committedAt?: string;
}

export interface WorkflowCheckpointRecoveryResult {
  status: "none" | "recovered" | "blocked";
  journal?: WorkflowCheckpointRecoveryJournal;
  unknownPaths?: string[];
}

export interface CheckpointBounds {
  manifestBytes: number;
  recordBytes: number;
  count: number;
}

function assertKnownFields(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
  label: string,
): void {
  const unknown = Object.keys(value).find((key) => !keys.has(key));
  if (unknown) throw new Error(`Invalid ${label}: unknown field ${unknown}`);
}

function boundedText(value: unknown, key: string, label: string): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    value.length > MAX_IDENTIFIER_LENGTH ||
    /[\u0000\r\n]/u.test(value)
  ) {
    throw new Error(`Invalid ${label}: ${key} must be a bounded string`);
  }
  return value;
}

function timestamp(value: unknown, key: string, label: string): string {
  const result = boundedText(value, key, label);
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u.test(result)) {
    throw new Error(`Invalid ${label}: ${key} must be an ISO timestamp`);
  }
  return result;
}

function nonNegativeInteger(
  value: unknown,
  key: string,
  label: string,
): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`Invalid ${label}: ${key} must be a non-negative integer`);
  }
  return value;
}

function positiveInteger(value: unknown, key: string, label: string): number {
  const result = nonNegativeInteger(value, key, label);
  if (result < 1) throw new Error(`Invalid ${label}: ${key} must be positive`);
  return result;
}

function hash(value: unknown, key: string, label: string): string {
  const result = boundedText(value, key, label);
  if (!HASH_PATTERN.test(result)) {
    throw new Error(`Invalid ${label}: ${key} must be a SHA-256 hash`);
  }
  return result;
}

function nullableHash(
  value: unknown,
  key: string,
  label: string,
): string | null {
  return value === null ? null : hash(value, key, label);
}

function safePath(value: unknown, key: string, label: string): string {
  const result = boundedText(value, key, label);
  return normalizeWorkflowRelativePath(result, `${label}: ${key}`);
}

export function canonical(value: unknown): string {
  return `${JSON.stringify(stableValue(value), null, 2)}\n`;
}

// stableValue-based on purpose: recorded checkpoint hashes depend on it, so it
// is not util.ts's code-unit canonicalHash.
export function canonicalHash(value: unknown): string {
  return sha256(JSON.stringify(stableValue(value)));
}

export function contentAddressHash(value: unknown): string {
  if (isRecord(value) && value.kind === "workflow-checkpoint-manifest") {
    const { manifestHash: _manifestHash, ...withoutHash } = value;
    return canonicalHash(withoutHash);
  }
  if (isRecord(value) && value.kind === "workflow-checkpoint-record") {
    const { recordHash: _recordHash, ...withoutHash } = value;
    return canonicalHash(withoutHash);
  }
  return canonicalHash(value);
}

export function contentPathFor(hashValue: string): string {
  return `${WORKFLOW_CHECKPOINT_CONTENT_DIRECTORY}/${hashValue}.txt`;
}

export function manifestPathFor(hashValue: string): string {
  return `${WORKFLOW_CHECKPOINT_MANIFEST_DIRECTORY}/${hashValue}.json`;
}

export function recordPathFor(hashValue: string): string {
  return `${WORKFLOW_CHECKPOINT_RECORD_DIRECTORY}/${hashValue}.json`;
}

function parseMaterialIdentity(
  value: unknown,
  label: string,
): WorkflowCheckpointMaterialIdentity {
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set(["path", "exists", "bytes", "sha256"]),
    label,
  );
  const pathValue = safePath(value.path, "path", label);
  if (typeof value.exists !== "boolean") {
    throw new Error(`Invalid ${label}: exists must be a boolean`);
  }
  const bytes = nonNegativeInteger(value.bytes, "bytes", label);
  const digest = nullableHash(value.sha256, "sha256", label);
  if (
    (!value.exists && (bytes !== 0 || digest !== null)) ||
    (value.exists && (bytes < 1 || digest === null))
  ) {
    throw new Error(`Invalid ${label}: identity is inconsistent`);
  }
  return { path: pathValue, exists: value.exists, bytes, sha256: digest };
}

function parseMaterialReference(
  value: unknown,
  label: string,
): WorkflowCheckpointMaterialReference {
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set(["path", "contentPath", "exists", "bytes", "sha256"]),
    label,
  );
  const { contentPath: rawContentPath, ...material } = value;
  const identity = parseMaterialIdentity(material, label);
  const contentPath =
    rawContentPath === null
      ? null
      : safePath(rawContentPath, "contentPath", label);
  if (!identity.exists && contentPath !== null) {
    throw new Error(`Invalid ${label}: missing material cannot have content`);
  }
  if (
    identity.exists &&
    (contentPath === null || contentPath !== contentPathFor(identity.sha256!))
  ) {
    throw new Error(`Invalid ${label}: contentPath is not content-addressed`);
  }
  return { ...identity, contentPath };
}

function parsePendingActionIdentity(
  value: unknown,
  label: string,
): WorkflowCheckpointPendingActionIdentity {
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set(["id", "path", "exists", "bytes", "sha256"]),
    label,
  );
  const { id, ...material } = value;
  return {
    id: boundedText(id, "id", label),
    ...parseMaterialIdentity(material, label),
  };
}

function parseTrajectoryIdentity(
  value: unknown,
  label: string,
): WorkflowCheckpointTrajectoryIdentity {
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set(["path", "exists", "bytes", "sha256", "offset", "prefixSha256"]),
    label,
  );
  const {
    offset: rawOffset,
    prefixSha256: rawPrefixSha256,
    ...material
  } = value;
  const identity = parseMaterialIdentity(material, label);
  const offset = nonNegativeInteger(rawOffset, "offset", label);
  const prefixSha256 = hash(rawPrefixSha256, "prefixSha256", label);
  if (!identity.exists || offset > identity.bytes) {
    throw new Error(`Invalid ${label}: offset is inconsistent`);
  }
  return { ...identity, offset, prefixSha256 };
}

function parseArtifactVersionReference(
  value: unknown,
  label: string,
): WorkflowCheckpointArtifactVersionReference {
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set(["artifactId", "versionId", "path", "contentHash", "bytes"]),
    label,
  );
  return {
    artifactId: boundedText(value.artifactId, "artifactId", label),
    versionId: boundedText(value.versionId, "versionId", label),
    path: safePath(value.path, "path", label),
    contentHash: hash(value.contentHash, "contentHash", label),
    bytes: positiveInteger(value.bytes, "bytes", label),
  };
}

export function parseCheckpointManifest(
  value: unknown,
  bounds: CheckpointBounds,
): WorkflowCheckpointManifest {
  const label = "Workflow checkpoint manifest";
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "kind",
      "manifestHash",
      "runId",
      "revision",
      "execution",
      "pendingAction",
      "nodeId",
      "cycleId",
      "attemptId",
      "state",
      "context",
      "artifacts",
      "trajectory",
      "artifactVersions",
      "createdAt",
    ]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_CHECKPOINT_SCHEMA_VERSION ||
    value.kind !== "workflow-checkpoint-manifest"
  ) {
    throw new Error(`Invalid ${label}: schema identity is invalid`);
  }
  const artifactVersions = value.artifactVersions;
  if (
    !Array.isArray(artifactVersions) ||
    artifactVersions.length > MAX_CHECKPOINT_ENTRIES
  ) {
    throw new Error(`Invalid ${label}: artifactVersions are outside the bound`);
  }
  const parsed: WorkflowCheckpointManifest = {
    schemaVersion: WORKFLOW_CHECKPOINT_SCHEMA_VERSION,
    kind: "workflow-checkpoint-manifest" as const,
    manifestHash: hash(value.manifestHash, "manifestHash", label),
    runId: boundedText(value.runId, "runId", label),
    revision: nonNegativeInteger(value.revision, "revision", label),
    execution: parseExecutionIdentity(value.execution, `${label}.execution`),
    pendingAction:
      value.pendingAction === null
        ? null
        : parsePendingActionIdentity(
            value.pendingAction,
            `${label}.pendingAction`,
          ),
    nodeId:
      value.nodeId === null ? null : boundedText(value.nodeId, "nodeId", label),
    cycleId:
      value.cycleId === null
        ? null
        : boundedText(value.cycleId, "cycleId", label),
    attemptId:
      value.attemptId === null
        ? null
        : boundedText(value.attemptId, "attemptId", label),
    state: parseMaterialIdentity(value.state, `${label}.state`),
    context: parseMaterialIdentity(value.context, `${label}.context`),
    artifacts: parseMaterialIdentity(value.artifacts, `${label}.artifacts`),
    trajectory: parseTrajectoryIdentity(
      value.trajectory,
      `${label}.trajectory`,
    ),
    artifactVersions: artifactVersions.map((entry, index) =>
      parseArtifactVersionReference(
        entry,
        `${label}.artifactVersions[${index}]`,
      ),
    ),
    createdAt: timestamp(value.createdAt, "createdAt", label),
  };
  if (Buffer.byteLength(canonical(parsed), "utf8") > bounds.manifestBytes) {
    throw new Error(`Invalid ${label}: exceeds ${bounds.manifestBytes} bytes`);
  }
  return parsed;
}

export function parseCheckpointRecord(
  value: unknown,
  bounds: CheckpointBounds,
): WorkflowCheckpointRecord {
  const label = "Workflow checkpoint record";
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "kind",
      "recordHash",
      "runId",
      "revision",
      "manifestHash",
      "state",
      "pendingAction",
      "context",
      "artifacts",
      "trajectory",
    ]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_CHECKPOINT_SCHEMA_VERSION ||
    value.kind !== "workflow-checkpoint-record"
  ) {
    throw new Error(`Invalid ${label}: schema identity is invalid`);
  }
  const parsed: WorkflowCheckpointRecord = {
    schemaVersion: WORKFLOW_CHECKPOINT_SCHEMA_VERSION,
    kind: "workflow-checkpoint-record" as const,
    recordHash: hash(value.recordHash, "recordHash", label),
    runId: boundedText(value.runId, "runId", label),
    revision: nonNegativeInteger(value.revision, "revision", label),
    manifestHash: hash(value.manifestHash, "manifestHash", label),
    state: parseMaterialReference(value.state, `${label}.state`),
    pendingAction: parseMaterialReference(
      value.pendingAction,
      `${label}.pendingAction`,
    ),
    context: parseMaterialReference(value.context, `${label}.context`),
    artifacts: parseMaterialReference(value.artifacts, `${label}.artifacts`),
    trajectory: parseMaterialReference(value.trajectory, `${label}.trajectory`),
  };
  if (Buffer.byteLength(canonical(parsed), "utf8") > bounds.recordBytes) {
    throw new Error(`Invalid ${label}: exceeds ${bounds.recordBytes} bytes`);
  }
  return parsed;
}

export function parseCheckpointIndex(
  value: unknown,
  bounds?: CheckpointBounds,
): WorkflowCheckpointIndex {
  const label = "Workflow checkpoint index";
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set(["schemaVersion", "kind", "runId", "records"]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_CHECKPOINT_SCHEMA_VERSION ||
    value.kind !== "workflow-checkpoint-index"
  ) {
    throw new Error(`Invalid ${label}: schema identity is invalid`);
  }
  if (
    !Array.isArray(value.records) ||
    value.records.length > (bounds?.count ?? MAX_CHECKPOINT_ENTRIES)
  ) {
    throw new Error(`Invalid ${label}: records are outside the bound`);
  }
  const records = value.records.map((entry, index) => {
    if (!isRecord(entry)) {
      throw new Error(`Invalid ${label}: records[${index}] must be an object`);
    }
    assertKnownFields(
      entry,
      new Set(["recordHash", "manifestHash", "revision"]),
      label,
    );
    return {
      recordHash: hash(entry.recordHash, "recordHash", label),
      manifestHash: hash(entry.manifestHash, "manifestHash", label),
      revision: nonNegativeInteger(entry.revision, "revision", label),
    };
  });
  const recordKeys = new Set<string>();
  const manifestHashes = new Set<string>();
  for (const record of records) {
    if (
      recordKeys.has(record.recordHash) ||
      manifestHashes.has(record.manifestHash)
    ) {
      throw new Error(`Invalid ${label}: duplicate record identity`);
    }
    recordKeys.add(record.recordHash);
    manifestHashes.add(record.manifestHash);
  }
  records.sort(
    (left, right) =>
      right.revision - left.revision ||
      left.recordHash.localeCompare(right.recordHash),
  );
  return {
    schemaVersion: WORKFLOW_CHECKPOINT_SCHEMA_VERSION,
    kind: "workflow-checkpoint-index",
    runId: boundedText(value.runId, "runId", label),
    records,
  };
}

export function parseRecoveryJournal(
  value: unknown,
  bounds: CheckpointBounds,
): WorkflowCheckpointRecoveryJournal {
  const label = "Workflow checkpoint recovery journal";
  if (!isRecord(value)) throw new Error(`Invalid ${label}: must be an object`);
  assertKnownFields(
    value,
    new Set([
      "schemaVersion",
      "kind",
      "status",
      "journalId",
      "runId",
      "execution",
      "checkpointRecordHash",
      "records",
      "recoveryEvent",
      "createdAt",
      "committedAt",
    ]),
    label,
  );
  if (
    value.schemaVersion !== WORKFLOW_CHECKPOINT_RECOVERY_SCHEMA_VERSION ||
    value.kind !== "workflow-checkpoint-recovery-journal" ||
    (value.status !== "prepared" && value.status !== "committed")
  ) {
    throw new Error(`Invalid ${label}: schema identity is invalid`);
  }
  if (
    !Array.isArray(value.records) ||
    value.records.length === 0 ||
    value.records.length > MAX_RECOVERY_RECORDS
  ) {
    throw new Error(`Invalid ${label}: records are outside the bound`);
  }
  const records: WorkflowCheckpointRecoveryJournalRecord[] = value.records.map(
    (entry, index) => {
      if (!isRecord(entry)) {
        throw new Error(
          `Invalid ${label}: records[${index}] must be an object`,
        );
      }
      assertKnownFields(
        entry,
        new Set(["path", "previous", "intended", "contentPath"]),
        label,
      );
      const intended = parseMaterialIdentity(
        entry.intended,
        `${label}.intended`,
      );
      const contentPath =
        entry.contentPath === null
          ? null
          : safePath(entry.contentPath, "contentPath", label);
      if (intended.exists && contentPath !== contentPathFor(intended.sha256!)) {
        throw new Error(`Invalid ${label}: intended content is not addressed`);
      }
      if (!intended.exists && contentPath !== null) {
        throw new Error(
          `Invalid ${label}: missing intended content is addressed`,
        );
      }
      const pathValue = safePath(entry.path, "path", label);
      const previous = parseMaterialIdentity(
        entry.previous,
        `${label}.previous`,
      );
      if (previous.path !== pathValue || intended.path !== pathValue) {
        throw new Error(`Invalid ${label}: record path identity is invalid`);
      }
      return { path: pathValue, previous, intended, contentPath };
    },
  );
  records.sort((left, right) => left.path.localeCompare(right.path));
  const recoveryPaths = new Set([
    STATE_PATH,
    PENDING_PATH,
    CONTEXT_PATH,
    ARTIFACTS_PATH,
    TRAJECTORY_PATH,
  ]);
  if (
    records.some((record) => !recoveryPaths.has(record.path)) ||
    new Set(records.map((record) => record.path)).size !== records.length ||
    records.length !== recoveryPaths.size ||
    [...recoveryPaths].some(
      (pathValue) => !records.some((record) => record.path === pathValue),
    )
  ) {
    throw new Error(`Invalid ${label}: recovery path is not a Run record`);
  }
  const recoveryEvent = parseTrajectoryEvent(value.recoveryEvent, label);
  if (recoveryEvent.type !== "recovery_reconciled") {
    throw new Error(`Invalid ${label}: recoveryEvent type is invalid`);
  }
  const parsed: WorkflowCheckpointRecoveryJournal = {
    schemaVersion: WORKFLOW_CHECKPOINT_RECOVERY_SCHEMA_VERSION,
    kind: "workflow-checkpoint-recovery-journal",
    status: value.status,
    journalId: boundedText(value.journalId, "journalId", label),
    runId: boundedText(value.runId, "runId", label),
    execution: parseExecutionIdentity(value.execution, `${label}.execution`),
    checkpointRecordHash: hash(
      value.checkpointRecordHash,
      "checkpointRecordHash",
      label,
    ),
    records,
    recoveryEvent,
    createdAt: timestamp(value.createdAt, "createdAt", label),
    ...(value.committedAt === undefined
      ? {}
      : { committedAt: timestamp(value.committedAt, "committedAt", label) }),
  };
  if (
    (parsed.status === "committed") !== (parsed.committedAt !== undefined) ||
    parsed.recoveryEvent.runId !== parsed.runId ||
    Buffer.byteLength(canonical(parsed), "utf8") > bounds.recordBytes
  ) {
    throw new Error(`Invalid ${label}: evidence is inconsistent or oversized`);
  }
  return parsed;
}

function parseTrajectoryEvent(value: unknown, label: string): TrajectoryEvent {
  if (!isRecord(value))
    throw new Error(`Invalid ${label}: event must be an object`);
  assertKnownFields(
    value,
    new Set(["sequence", "timestamp", "type", "runId", "data"]),
    label,
  );
  const sequence = positiveInteger(value.sequence, "sequence", label);
  const type = value.type;
  if (
    typeof type !== "string" ||
    !TRAJECTORY_EVENT_TYPES.has(type as TrajectoryEvent["type"])
  ) {
    throw new Error(`Invalid ${label}: event type is invalid`);
  }
  if (!isRecord(value.data))
    throw new Error(`Invalid ${label}: event data is invalid`);
  return {
    sequence,
    timestamp: timestamp(value.timestamp, "timestamp", label),
    type: type as TrajectoryEvent["type"],
    runId: boundedText(value.runId, "runId", label),
    data: value.data,
  };
}

export function parseTrajectory(raw: string, runId: string): TrajectoryEvent[] {
  const events: TrajectoryEvent[] = [];
  let expectedSequence = 1;
  for (const [index, line] of raw.split(/\r?\n/u).entries()) {
    if (line.length === 0) continue;
    let parsed: unknown;
    try {
      parsed = JSON.parse(line) as unknown;
    } catch (error) {
      throw new Error(
        `Invalid checkpoint trajectory event at line ${index + 1}`,
        {
          cause: error,
        },
      );
    }
    const event = parseTrajectoryEvent(
      parsed,
      `checkpoint trajectory line ${index + 1}`,
    );
    if (event.sequence !== expectedSequence || event.runId !== runId) {
      throw new Error(
        `Invalid checkpoint trajectory sequence at line ${index + 1}`,
      );
    }
    events.push(event);
    expectedSequence += 1;
  }
  if (events.length === 0)
    throw new Error("Invalid checkpoint trajectory: no events");
  return events;
}
