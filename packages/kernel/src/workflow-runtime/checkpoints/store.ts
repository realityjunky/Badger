import { readOptionalEngineRunText } from "../../engine/protected-run-file.js";
import type { RuntimeIdentity } from "../../engine/types.js";
import type { WorkflowDurabilityProfile } from "../../types.js";
import { parseWorkflowDurabilityProfile } from "../durability.js";
import {
  ARTIFACTS_PATH,
  CONTEXT_PATH,
  PENDING_PATH,
  STATE_PATH,
  TRAJECTORY_PATH,
  WORKFLOW_CHECKPOINT_INDEX_PATH,
  contentAddressHash,
  contentPathFor,
  manifestPathFor,
  parseCheckpointIndex,
  parseCheckpointManifest,
  parseCheckpointRecord,
  recordPathFor,
  type CheckpointBounds,
  type WorkflowCheckpointIndex,
  type WorkflowCheckpointIndexEntry,
  type WorkflowCheckpointManifest,
  type WorkflowCheckpointMaterialIdentity,
  type WorkflowCheckpointMaterialReference,
  type WorkflowCheckpointRecord,
} from "./schema.js";
import { contentIdentity, parseExecutionIdentity } from "./shared.js";

export { contentPathFor, manifestPathFor, recordPathFor };

export function checkpointBounds(
  profile: WorkflowDurabilityProfile,
): CheckpointBounds {
  const parsed = parseWorkflowDurabilityProfile(profile);
  if (!parsed.capabilities.includes("verified-checkpoints")) {
    throw new Error(
      "Workflow durability profile has no verified checkpoint capability",
    );
  }
  const manifestBytes = parsed.bounds.checkpointManifestBytes;
  const recordBytes = parsed.bounds.checkpointRecordBytes;
  const count = parsed.bounds.checkpointCount;
  if (
    manifestBytes === undefined ||
    recordBytes === undefined ||
    count === undefined
  ) {
    throw new Error("Workflow checkpoint bounds are missing");
  }
  return { manifestBytes, recordBytes, count };
}

export function maxBytesForPath(
  profile: WorkflowDurabilityProfile,
  relativePath: string,
): number {
  if (relativePath === STATE_PATH) return profile.bounds.runStateBytes;
  if (relativePath === PENDING_PATH) return profile.bounds.pendingActionBytes;
  if (relativePath === TRAJECTORY_PATH) return profile.bounds.trajectoryBytes;
  if (relativePath === ARTIFACTS_PATH) return profile.bounds.artifactsBytes;
  return Math.max(profile.bounds.runStateBytes, profile.bounds.artifactsBytes);
}

export async function readRaw(
  runRoot: string,
  relativePath: string,
  maxBytes: number,
  label: string,
): Promise<string | null> {
  return readOptionalEngineRunText(runRoot, relativePath, maxBytes, label);
}

export async function readMaterial(
  runRoot: string,
  relativePath: string,
  maxBytes: number,
  label: string,
): Promise<{
  content: string | null;
  identity: WorkflowCheckpointMaterialIdentity;
}> {
  const content = await readRaw(runRoot, relativePath, maxBytes, label);
  return {
    content,
    identity: { path: relativePath, ...contentIdentity(content) },
  };
}

export async function readReferencedContent(
  runRoot: string,
  reference: WorkflowCheckpointMaterialReference,
  maxBytes: number,
  label: string,
): Promise<string | null> {
  if (!reference.exists || reference.contentPath === null) return null;
  const content = await readRaw(
    runRoot,
    reference.contentPath,
    maxBytes,
    label,
  );
  if (content === null) throw new Error(`${label} content is missing`);
  const identity = contentIdentity(content);
  if (
    !identity.exists ||
    identity.bytes !== reference.bytes ||
    identity.sha256 !== reference.sha256
  ) {
    throw new Error(`${label} content identity is invalid`);
  }
  return content;
}

async function readIndexWithBounds(
  runRoot: string,
  profile?: WorkflowDurabilityProfile,
): Promise<WorkflowCheckpointIndex | null> {
  const bounds = profile ? checkpointBounds(profile) : undefined;
  const raw = await readRaw(
    runRoot,
    WORKFLOW_CHECKPOINT_INDEX_PATH,
    bounds?.recordBytes ?? 16 * 1024 * 1024,
    "Workflow checkpoint index",
  );
  if (raw === null) return null;
  if (
    Buffer.byteLength(raw, "utf8") > (bounds?.recordBytes ?? 16 * 1024 * 1024)
  ) {
    throw new Error("Workflow checkpoint index is oversized");
  }
  return parseCheckpointIndex(JSON.parse(raw) as unknown, bounds);
}

async function readAddressedJson(
  runRoot: string,
  relativePath: string,
  expectedHash: string,
  maxBytes: number,
  label: string,
): Promise<unknown> {
  const raw = await readRaw(runRoot, relativePath, maxBytes, label);
  if (raw === null) throw new Error(`${label} is missing`);
  const value = JSON.parse(raw) as unknown;
  if (contentAddressHash(value) !== expectedHash)
    throw new Error(`${label} content address is invalid`);
  return value;
}

export async function readRecordAndManifest(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  entry: WorkflowCheckpointIndexEntry,
): Promise<{
  record: WorkflowCheckpointRecord;
  manifest: WorkflowCheckpointManifest;
}> {
  const bounds = checkpointBounds(profile);
  const recordValue = await readAddressedJson(
    runRoot,
    recordPathFor(entry.recordHash),
    entry.recordHash,
    bounds.recordBytes,
    "Workflow checkpoint record",
  );
  const record = parseCheckpointRecord(recordValue, bounds);
  if (
    record.manifestHash !== entry.manifestHash ||
    record.revision !== entry.revision
  ) {
    throw new Error("Workflow checkpoint record index identity is invalid");
  }
  const manifestValue = await readAddressedJson(
    runRoot,
    manifestPathFor(entry.manifestHash),
    entry.manifestHash,
    bounds.manifestBytes,
    "Workflow checkpoint manifest",
  );
  const manifest = parseCheckpointManifest(manifestValue, bounds);
  if (
    manifest.runId !== record.runId ||
    manifest.revision !== record.revision
  ) {
    throw new Error("Workflow checkpoint manifest identity is invalid");
  }
  if (
    manifest.manifestHash !== entry.manifestHash ||
    record.recordHash !== entry.recordHash
  ) {
    throw new Error("Workflow checkpoint content address is invalid");
  }
  if (
    record.state.path !== STATE_PATH ||
    record.pendingAction.path !== PENDING_PATH ||
    record.context.path !== CONTEXT_PATH ||
    record.artifacts.path !== ARTIFACTS_PATH ||
    record.trajectory.path !== TRAJECTORY_PATH ||
    manifest.state.path !== STATE_PATH ||
    manifest.context.path !== CONTEXT_PATH ||
    manifest.artifacts.path !== ARTIFACTS_PATH ||
    manifest.trajectory.path !== TRAJECTORY_PATH ||
    (manifest.pendingAction !== null &&
      manifest.pendingAction.path !== PENDING_PATH)
  ) {
    throw new Error("Workflow checkpoint record paths are invalid");
  }
  return { record, manifest };
}

export async function readWorkflowCheckpointIndex(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
): Promise<WorkflowCheckpointIndex | null> {
  return readIndexWithBounds(runRoot, parseWorkflowDurabilityProfile(profile));
}

export async function readWorkflowCheckpointRecord(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  entry: WorkflowCheckpointIndexEntry,
): Promise<WorkflowCheckpointRecord> {
  return (await readRecordAndManifest(runRoot, profile, entry)).record;
}

export async function readWorkflowCheckpointManifest(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  entry: WorkflowCheckpointIndexEntry,
): Promise<WorkflowCheckpointManifest> {
  return (await readRecordAndManifest(runRoot, profile, entry)).manifest;
}

export async function readWorkflowCheckpointIdentity(
  runRoot: string,
): Promise<{ runId: string; execution: RuntimeIdentity } | undefined> {
  const index = await readIndexWithBounds(runRoot);
  if (!index || index.records.length === 0) return undefined;
  for (const entry of index.records) {
    try {
      const raw = await readRaw(
        runRoot,
        manifestPathFor(entry.manifestHash),
        16 * 1024 * 1024,
        "Workflow checkpoint manifest",
      );
      if (raw === null) continue;
      const value = JSON.parse(raw) as Record<string, unknown>;
      const execution = parseExecutionIdentity(
        value.execution,
        "Workflow checkpoint manifest execution",
      );
      if (execution.durabilityProfile) return { runId: index.runId, execution };
    } catch (error) {
      if (error instanceof Error && "finding" in error) throw error;
      continue;
    }
  }
  return undefined;
}
