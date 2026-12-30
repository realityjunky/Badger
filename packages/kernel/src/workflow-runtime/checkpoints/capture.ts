import { ensureProtectedProjectDirectory } from "../../engine/protected-project-path.js";
import {
  removeEngineRunFile,
  writeEngineRunText,
} from "../../engine/protected-run-file.js";
import { parsePendingActionValue } from "../../engine/run-store.js";
import { parseRunStateValue } from "../../engine/state.js";
import type {
  EngineAction,
  RunState,
  RuntimeIdentity,
} from "../../engine/types.js";
import type { SkillPackage } from "../../skill-runtime/types.js";
import type { WorkflowDurabilityProfile } from "../../types.js";
import { sha256 } from "../../util.js";
import { parseWorkflowDurabilityProfile } from "../durability.js";
import {
  ARTIFACTS_PATH,
  CONTEXT_PATH,
  PENDING_PATH,
  STATE_PATH,
  TRAJECTORY_PATH,
  WORKFLOW_CHECKPOINT_CONTENT_DIRECTORY,
  WORKFLOW_CHECKPOINT_DIRECTORY,
  WORKFLOW_CHECKPOINT_INDEX_PATH,
  WORKFLOW_CHECKPOINT_MANIFEST_DIRECTORY,
  WORKFLOW_CHECKPOINT_RECORD_DIRECTORY,
  WORKFLOW_CHECKPOINT_SCHEMA_VERSION,
  canonical,
  canonicalHash,
  contentPathFor,
  manifestPathFor,
  parseCheckpointManifest,
  parseCheckpointRecord,
  parseTrajectory,
  recordPathFor,
  type WorkflowCheckpointIndex,
  type WorkflowCheckpointIndexEntry,
  type WorkflowCheckpointManifest,
  type WorkflowCheckpointMaterialReference,
  type WorkflowCheckpointRecord,
} from "./schema.js";
import {
  artifactVersionReferences,
  contentIdentity,
  currentNodeIdentity,
  identityOf,
  sameStableValue,
} from "./shared.js";
import {
  checkpointBounds,
  maxBytesForPath,
  readMaterial,
  readRaw,
  readWorkflowCheckpointIndex,
  readWorkflowCheckpointRecord,
} from "./store.js";
import { readWorkflowCheckpointRecoveryJournal } from "./recovery.js";

interface BuiltCheckpoint {
  manifest: WorkflowCheckpointManifest;
  record: WorkflowCheckpointRecord;
  contents: Map<string, string>;
}

export async function publishContent(
  runRoot: string,
  reference: WorkflowCheckpointMaterialReference,
  content: string,
  maxBytes: number,
): Promise<void> {
  if (!reference.contentPath)
    throw new Error("Cannot publish missing checkpoint content");
  await ensureProtectedProjectDirectory(
    runRoot,
    WORKFLOW_CHECKPOINT_CONTENT_DIRECTORY,
    {
      label: "Workflow checkpoint content",
    },
  );
  const existing = await readRaw(
    runRoot,
    reference.contentPath,
    maxBytes,
    "Workflow checkpoint content",
  );
  if (existing !== null) {
    if (existing !== content)
      throw new Error("Workflow checkpoint content identity changed");
    return;
  }
  try {
    await writeEngineRunText(
      runRoot,
      reference.contentPath,
      content,
      maxBytes,
      "Workflow checkpoint content",
      { exclusive: true, maxBytes },
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const raced = await readRaw(
      runRoot,
      reference.contentPath,
      maxBytes,
      "Workflow checkpoint content",
    );
    if (raced !== content) throw error;
  }
}

async function publishJson(
  runRoot: string,
  relativePath: string,
  value: unknown,
  maxBytes: number,
  label: string,
): Promise<void> {
  const content = canonical(value);
  const existing = await readRaw(runRoot, relativePath, maxBytes, label);
  if (existing !== null) {
    if (relativePath === WORKFLOW_CHECKPOINT_INDEX_PATH) {
      await writeEngineRunText(
        runRoot,
        relativePath,
        content,
        maxBytes,
        label,
        {
          maxBytes,
        },
      );
      return;
    }
    if (existing !== content)
      throw new Error(`${label} content identity changed`);
    return;
  }
  try {
    await writeEngineRunText(runRoot, relativePath, content, maxBytes, label, {
      exclusive: true,
      maxBytes,
    });
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    const raced = await readRaw(runRoot, relativePath, maxBytes, label);
    if (raced !== content) throw error;
  }
}

async function captureMaterial(
  runRoot: string,
  relativePath: string,
  maxBytes: number,
  label: string,
): Promise<{
  reference: WorkflowCheckpointMaterialReference;
  content: string | null;
}> {
  const material = await readMaterial(runRoot, relativePath, maxBytes, label);
  if (material.content === null) {
    return {
      content: null,
      reference: { ...material.identity, contentPath: null },
    };
  }
  return {
    content: material.content,
    reference: {
      ...material.identity,
      contentPath: contentPathFor(material.identity.sha256!),
    },
  };
}

async function buildCheckpoint(options: {
  runRoot: string;
  state: RunState;
  pending: EngineAction | null;
  identity: RuntimeIdentity;
  package: SkillPackage;
  profile: WorkflowDurabilityProfile;
}): Promise<BuiltCheckpoint> {
  const bounds = checkpointBounds(options.profile);
  const stateMaterial = await captureMaterial(
    options.runRoot,
    STATE_PATH,
    options.profile.bounds.runStateBytes,
    "Workflow checkpoint state",
  );
  if (!stateMaterial.content)
    throw new Error("Workflow checkpoint state is missing");
  const parsedState = parseRunStateValue(
    JSON.parse(stateMaterial.content) as unknown,
  );
  if (!sameStableValue(parsedState, options.state))
    throw new Error("Workflow checkpoint state changed during capture");
  const pendingMaterial = await captureMaterial(
    options.runRoot,
    PENDING_PATH,
    options.profile.bounds.pendingActionBytes,
    "Workflow checkpoint pending action",
  );
  const contextMaterial = await captureMaterial(
    options.runRoot,
    CONTEXT_PATH,
    Math.max(
      options.profile.bounds.runStateBytes,
      options.profile.bounds.artifactsBytes,
    ),
    "Workflow checkpoint context",
  );
  const artifactsMaterial = await captureMaterial(
    options.runRoot,
    ARTIFACTS_PATH,
    options.profile.bounds.artifactsBytes,
    "Workflow checkpoint artifacts",
  );
  const trajectoryMaterial = await captureMaterial(
    options.runRoot,
    TRAJECTORY_PATH,
    options.profile.bounds.trajectoryBytes,
    "Workflow checkpoint trajectory",
  );
  if (!trajectoryMaterial.content)
    throw new Error("Workflow checkpoint trajectory is missing");
  parseTrajectory(trajectoryMaterial.content, options.state.runId);
  const trajectoryBytes = Buffer.byteLength(trajectoryMaterial.content, "utf8");
  if (trajectoryBytes !== trajectoryMaterial.reference.bytes)
    throw new Error("Workflow checkpoint trajectory size changed");
  const pending = pendingMaterial.content
    ? parsePendingActionValue(JSON.parse(pendingMaterial.content) as unknown)
    : null;
  if (Boolean(pending) !== Boolean(options.pending))
    throw new Error(
      "Workflow checkpoint pending action changed during capture",
    );
  if (
    pending &&
    options.pending &&
    !sameStableValue(pending, options.pending)
  ) {
    throw new Error(
      "Workflow checkpoint pending action changed during capture",
    );
  }
  if (options.state.pending !== (pending?.id ?? null)) {
    throw new Error("Workflow checkpoint pending action does not match state");
  }
  const artifactVersions = await artifactVersionReferences(
    options.runRoot,
    options.package,
    options.state,
    options.profile,
  );
  const runtimeState = options.state.workflowRuntime;
  const manifestWithoutHash = {
    schemaVersion: WORKFLOW_CHECKPOINT_SCHEMA_VERSION,
    kind: "workflow-checkpoint-manifest" as const,
    runId: options.state.runId,
    revision: runtimeState?.revision ?? 0,
    execution: structuredClone(options.identity),
    pendingAction: pending
      ? { id: pending.id, ...identityOf(pendingMaterial.reference) }
      : null,
    nodeId: currentNodeIdentity(options.state, options.identity, pending),
    cycleId:
      runtimeState?.currentCycle?.id ??
      runtimeState?.currentAttempt?.cycleId ??
      null,
    attemptId: runtimeState?.currentAttempt?.id ?? null,
    state: identityOf(stateMaterial.reference),
    context: identityOf(contextMaterial.reference),
    artifacts: identityOf(artifactsMaterial.reference),
    trajectory: {
      ...identityOf(trajectoryMaterial.reference),
      offset: trajectoryBytes,
      prefixSha256: sha256(Buffer.from(trajectoryMaterial.content, "utf8")),
    },
    artifactVersions,
    createdAt: new Date().toISOString(),
  };
  const manifest: WorkflowCheckpointManifest = {
    ...manifestWithoutHash,
    manifestHash: canonicalHash(manifestWithoutHash),
  };
  parseCheckpointManifest(manifest, bounds);
  const recordWithoutHash = {
    schemaVersion: WORKFLOW_CHECKPOINT_SCHEMA_VERSION,
    kind: "workflow-checkpoint-record" as const,
    runId: options.state.runId,
    revision: manifest.revision,
    manifestHash: manifest.manifestHash,
    state: stateMaterial.reference,
    pendingAction: pendingMaterial.reference,
    context: contextMaterial.reference,
    artifacts: artifactsMaterial.reference,
    trajectory: trajectoryMaterial.reference,
  };
  const record: WorkflowCheckpointRecord = {
    ...recordWithoutHash,
    recordHash: canonicalHash(recordWithoutHash),
  };
  parseCheckpointRecord(record, bounds);
  return {
    manifest,
    record,
    contents: new Map(
      [
        stateMaterial,
        pendingMaterial,
        contextMaterial,
        artifactsMaterial,
        trajectoryMaterial,
      ]
        .filter(
          (material): material is typeof material & { content: string } =>
            material.content !== null,
        )
        .map((material) => [material.reference.contentPath!, material.content]),
    ),
  };
}

async function activeRecoveryRecordHash(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
): Promise<string | undefined> {
  return (await readWorkflowCheckpointRecoveryJournal(runRoot, profile))
    ?.checkpointRecordHash;
}

async function cleanupRetainedCheckpoints(
  runRoot: string,
  removed: readonly WorkflowCheckpointIndexEntry[],
  retained: readonly WorkflowCheckpointIndexEntry[],
  profile: WorkflowDurabilityProfile,
): Promise<void> {
  const retainedContent = new Set<string>();
  for (const entry of retained) {
    try {
      const record = await readWorkflowCheckpointRecord(
        runRoot,
        profile,
        entry,
      );
      for (const reference of [
        record.state,
        record.pendingAction,
        record.context,
        record.artifacts,
        record.trajectory,
      ]) {
        if (reference.contentPath) retainedContent.add(reference.contentPath);
      }
    } catch {
      return;
    }
  }
  for (const entry of removed) {
    let record: WorkflowCheckpointRecord;
    try {
      record = await readWorkflowCheckpointRecord(runRoot, profile, entry);
    } catch {
      continue;
    }
    await removeEngineRunFile(
      runRoot,
      recordPathFor(entry.recordHash),
      "Workflow checkpoint record",
    );
    await removeEngineRunFile(
      runRoot,
      manifestPathFor(entry.manifestHash),
      "Workflow checkpoint manifest",
    );
    for (const reference of [
      record.state,
      record.pendingAction,
      record.context,
      record.artifacts,
      record.trajectory,
    ]) {
      if (
        reference.contentPath &&
        !retainedContent.has(reference.contentPath)
      ) {
        await removeEngineRunFile(
          runRoot,
          reference.contentPath,
          "Workflow checkpoint content",
        );
      }
    }
  }
}

export async function createWorkflowCheckpoint(options: {
  runRoot: string;
  state: RunState;
  pending: EngineAction | null;
  identity: RuntimeIdentity;
  package: SkillPackage;
  profile: WorkflowDurabilityProfile;
}): Promise<WorkflowCheckpointManifest> {
  const profile = parseWorkflowDurabilityProfile(options.profile);
  const bounds = checkpointBounds(profile);
  const built = await buildCheckpoint({ ...options, profile });
  for (const [contentPath, content] of built.contents) {
    const originalPath =
      contentPath === built.record.state.contentPath
        ? built.record.state.path
        : contentPath === built.record.pendingAction.contentPath
          ? built.record.pendingAction.path
          : contentPath === built.record.context.contentPath
            ? built.record.context.path
            : contentPath === built.record.artifacts.contentPath
              ? built.record.artifacts.path
              : built.record.trajectory.path;
    await publishContent(
      options.runRoot,
      {
        path: originalPath,
        contentPath,
        ...contentIdentity(content),
      },
      content,
      maxBytesForPath(profile, originalPath),
    );
  }
  await ensureProtectedProjectDirectory(
    options.runRoot,
    WORKFLOW_CHECKPOINT_MANIFEST_DIRECTORY,
    {
      label: "Workflow checkpoint manifest",
    },
  );
  await ensureProtectedProjectDirectory(
    options.runRoot,
    WORKFLOW_CHECKPOINT_RECORD_DIRECTORY,
    {
      label: "Workflow checkpoint record",
    },
  );
  const manifestHash = built.manifest.manifestHash;
  const recordHash = built.record.recordHash;
  await publishJson(
    options.runRoot,
    manifestPathFor(manifestHash),
    built.manifest,
    bounds.manifestBytes,
    "Workflow checkpoint manifest",
  );
  await publishJson(
    options.runRoot,
    recordPathFor(recordHash),
    built.record,
    bounds.recordBytes,
    "Workflow checkpoint record",
  );
  const existing = await readWorkflowCheckpointIndex(options.runRoot, profile);
  if (existing && existing.runId !== options.state.runId) {
    throw new Error("Workflow checkpoint index Run identity is invalid");
  }
  const entry: WorkflowCheckpointIndexEntry = {
    recordHash,
    manifestHash,
    revision: built.manifest.revision,
  };
  const all = [
    ...(existing?.records ?? []).filter(
      (candidate) => candidate.recordHash !== recordHash,
    ),
    entry,
  ];
  all.sort(
    (left, right) =>
      right.revision - left.revision ||
      left.recordHash.localeCompare(right.recordHash),
  );
  const active = await activeRecoveryRecordHash(options.runRoot, profile);
  if (active && !all.some((candidate) => candidate.recordHash === active)) {
    throw new Error(
      "Workflow checkpoint retention cannot preserve the active recovery anchor",
    );
  }
  if (active) {
    const activeEntry = all.find(
      (candidate) => candidate.recordHash === active,
    )!;
    try {
      await readWorkflowCheckpointRecord(options.runRoot, profile, activeEntry);
    } catch (error) {
      throw new Error(
        "Workflow checkpoint retention cannot verify the active recovery anchor",
        { cause: error },
      );
    }
  }
  const top = all.slice(0, bounds.count);
  if (
    active &&
    bounds.count === 1 &&
    !top.some((candidate) => candidate.recordHash === active)
  ) {
    throw new Error(
      "Workflow checkpoint retention cannot preserve the active recovery anchor",
    );
  }
  let retained = top;
  if (
    active &&
    all.some((candidate) => candidate.recordHash === active) &&
    !retained.some((candidate) => candidate.recordHash === active)
  ) {
    retained = [
      ...retained.slice(0, Math.max(0, bounds.count - 1)),
      all.find((candidate) => candidate.recordHash === active)!,
    ];
    retained.sort(
      (left, right) =>
        right.revision - left.revision ||
        left.recordHash.localeCompare(right.recordHash),
    );
  }
  const removed = all.filter(
    (candidate) =>
      !retained.some((kept) => kept.recordHash === candidate.recordHash),
  );
  const index: WorkflowCheckpointIndex = {
    schemaVersion: WORKFLOW_CHECKPOINT_SCHEMA_VERSION,
    kind: "workflow-checkpoint-index",
    runId: options.state.runId,
    records: retained,
  };
  await ensureProtectedProjectDirectory(
    options.runRoot,
    WORKFLOW_CHECKPOINT_DIRECTORY,
    {
      label: "Workflow checkpoint index",
    },
  );
  await publishJson(
    options.runRoot,
    WORKFLOW_CHECKPOINT_INDEX_PATH,
    index,
    bounds.recordBytes,
    "Workflow checkpoint index",
  );
  await cleanupRetainedCheckpoints(options.runRoot, removed, retained, profile);
  return built.manifest;
}

export async function verifyWorkflowCheckpointHead(options: {
  runRoot: string;
  state: RunState;
  pending: EngineAction | null;
  identity: RuntimeIdentity;
  package: SkillPackage;
  profile: WorkflowDurabilityProfile;
}): Promise<void> {
  await buildCheckpoint({
    ...options,
    profile: parseWorkflowDurabilityProfile(options.profile),
  });
}
