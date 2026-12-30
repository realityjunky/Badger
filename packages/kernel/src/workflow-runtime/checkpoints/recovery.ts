import { randomUUID } from "node:crypto";
import {
  removeEngineRunFile,
  writeEngineRunText,
} from "../../engine/protected-run-file.js";
import type { RuntimeIdentity, TrajectoryEvent } from "../../engine/types.js";
import type { WorkflowDurabilityProfile } from "../../types.js";
import {
  TRAJECTORY_PATH,
  WORKFLOW_CHECKPOINT_RECOVERY_JOURNAL_PATH,
  WORKFLOW_CHECKPOINT_RECOVERY_SCHEMA_VERSION,
  canonical,
  parseRecoveryJournal,
  type WorkflowCheckpointRecoveryJournal,
  type WorkflowCheckpointRecoveryJournalRecord,
  type WorkflowCheckpointRecoveryResult,
} from "./schema.js";
import {
  contentIdentity,
  invokeFault,
  isRecord,
  parseExecutionIdentity,
  sameIdentity,
  sameStableValue,
} from "./shared.js";
import {
  checkpointBounds,
  maxBytesForPath,
  readMaterial,
  readRaw,
  readReferencedContent,
  readWorkflowCheckpointIndex,
} from "./store.js";
import { verifyWorkflowCheckpointCandidate } from "./verify.js";

export function recoveryJournalFor(
  runId: string,
  identity: RuntimeIdentity,
  checkpointRecordHash: string,
  records: readonly WorkflowCheckpointRecoveryJournalRecord[],
  recoveryEvent: TrajectoryEvent,
): WorkflowCheckpointRecoveryJournal {
  return {
    schemaVersion: WORKFLOW_CHECKPOINT_RECOVERY_SCHEMA_VERSION,
    kind: "workflow-checkpoint-recovery-journal",
    status: "prepared",
    journalId: randomUUID(),
    runId,
    execution: structuredClone(identity),
    checkpointRecordHash,
    records: [...records].sort((left, right) =>
      left.path.localeCompare(right.path),
    ),
    recoveryEvent,
    createdAt: new Date().toISOString(),
  };
}

export async function writeRecoveryJournal(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  journal: WorkflowCheckpointRecoveryJournal,
  exclusive = false,
): Promise<void> {
  const bounds = checkpointBounds(profile);
  parseRecoveryJournal(journal, bounds);
  await writeEngineRunText(
    runRoot,
    WORKFLOW_CHECKPOINT_RECOVERY_JOURNAL_PATH,
    canonical(journal),
    bounds.recordBytes,
    "Workflow checkpoint recovery journal",
    { exclusive, maxBytes: bounds.recordBytes },
  );
}

export async function readWorkflowCheckpointRecoveryJournal(
  runRoot: string,
  profile?: WorkflowDurabilityProfile,
): Promise<WorkflowCheckpointRecoveryJournal | null> {
  const raw = await readRaw(
    runRoot,
    WORKFLOW_CHECKPOINT_RECOVERY_JOURNAL_PATH,
    profile ? checkpointBounds(profile).recordBytes : 16 * 1024 * 1024,
    "Workflow checkpoint recovery journal",
  );
  if (raw === null) return null;
  const value = JSON.parse(raw) as unknown;
  const execution = isRecord(value)
    ? parseExecutionIdentity(
        value.execution,
        "Workflow checkpoint recovery execution",
      )
    : undefined;
  const effectiveProfile = profile ?? execution?.durabilityProfile;
  if (!effectiveProfile)
    throw new Error("Workflow checkpoint recovery has no durability profile");
  const bounds = checkpointBounds(effectiveProfile);
  if (Buffer.byteLength(raw, "utf8") > bounds.recordBytes)
    throw new Error("Workflow checkpoint recovery journal is oversized");
  return parseRecoveryJournal(value, bounds);
}

async function clearRecoveryJournal(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  journal: WorkflowCheckpointRecoveryJournal,
): Promise<void> {
  const current = await readWorkflowCheckpointRecoveryJournal(runRoot, profile);
  if (
    !current ||
    current.journalId !== journal.journalId ||
    current.status !== "committed"
  ) {
    throw new Error(
      "Workflow checkpoint recovery journal changed before clearance",
    );
  }
  await invokeFault({ phase: "checkpoint-recovery-journal-clearance" });
  await removeEngineRunFile(
    runRoot,
    WORKFLOW_CHECKPOINT_RECOVERY_JOURNAL_PATH,
    "Workflow checkpoint recovery journal",
  );
}

export async function settleRecoveryJournal(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  journal: WorkflowCheckpointRecoveryJournal,
): Promise<WorkflowCheckpointRecoveryResult> {
  const index = await readWorkflowCheckpointIndex(runRoot, profile);
  const indexed = index?.records.find(
    (entry) => entry.recordHash === journal.checkpointRecordHash,
  );
  if (!indexed)
    throw new Error("Workflow checkpoint recovery record is not retained");
  const candidate = await verifyWorkflowCheckpointCandidate(
    runRoot,
    profile,
    indexed,
  );
  if (
    journal.runId !== candidate.state.runId ||
    !sameStableValue(journal.execution, candidate.identity)
  ) {
    throw new Error("Workflow checkpoint recovery identity is invalid");
  }
  const unknownPaths: string[] = [];
  const currentMaterials = new Map<string, string | null>();
  for (const record of journal.records) {
    const current = await readMaterial(
      runRoot,
      record.path,
      maxBytesForPath(profile, record.path),
      `Workflow checkpoint recovery record ${record.path}`,
    );
    if (
      !sameIdentity(current.identity, record.previous) &&
      !sameIdentity(current.identity, record.intended)
    ) {
      unknownPaths.push(record.path);
    }
    currentMaterials.set(record.path, current.content);
  }
  if (unknownPaths.length > 0)
    return { status: "blocked", journal, unknownPaths };
  for (const record of journal.records) {
    const current = currentMaterials.get(record.path);
    if (
      sameIdentity(
        { path: record.path, ...contentIdentity(current ?? null) },
        record.intended,
      )
    )
      continue;
    const contentPath = record.contentPath;
    if (!record.intended.exists || !contentPath) {
      await removeEngineRunFile(
        runRoot,
        record.path,
        `Workflow checkpoint recovery record ${record.path}`,
      );
    } else {
      const content =
        record.path === TRAJECTORY_PATH
          ? await readReferencedContent(
              runRoot,
              { ...record.intended, contentPath },
              profile.bounds.trajectoryBytes,
              "Workflow checkpoint recovery trajectory",
            )
          : await readRaw(
              runRoot,
              contentPath,
              maxBytesForPath(profile, record.path),
              `Workflow checkpoint recovery content ${record.path}`,
            );
      if (content === null)
        throw new Error(
          `Workflow checkpoint recovery content is missing: ${record.path}`,
        );
      const contentIdentityValue = contentIdentity(content);
      if (
        !record.intended.exists ||
        contentIdentityValue.bytes !== record.intended.bytes ||
        contentIdentityValue.sha256 !== record.intended.sha256
      ) {
        throw new Error(
          `Workflow checkpoint recovery content identity is invalid: ${record.path}`,
        );
      }
      await writeEngineRunText(
        runRoot,
        record.path,
        content,
        maxBytesForPath(profile, record.path),
        `Workflow checkpoint recovery record ${record.path}`,
      );
    }
    await invokeFault({
      phase: "checkpoint-recovery-record-write",
      path: record.path,
    });
    const verified = await readMaterial(
      runRoot,
      record.path,
      maxBytesForPath(profile, record.path),
      `Workflow checkpoint recovery record ${record.path}`,
    );
    if (!sameIdentity(verified.identity, record.intended)) {
      throw new Error(
        `Workflow checkpoint recovery record changed: ${record.path}`,
      );
    }
    await invokeFault({
      phase: "checkpoint-recovery-record-verification",
      path: record.path,
    });
  }
  const committedAt = journal.committedAt ?? new Date().toISOString();
  const committed: WorkflowCheckpointRecoveryJournal = {
    ...journal,
    status: "committed",
    committedAt,
  };
  await invokeFault({ phase: "checkpoint-recovery-commit-evidence" });
  await writeRecoveryJournal(runRoot, profile, committed);
  await clearRecoveryJournal(runRoot, profile, committed);
  return { status: "recovered", journal: committed };
}

export async function recoverWorkflowCheckpoint(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
): Promise<WorkflowCheckpointRecoveryResult> {
  const journal = await readWorkflowCheckpointRecoveryJournal(runRoot, profile);
  if (!journal) return { status: "none" };
  return settleRecoveryJournal(runRoot, profile, journal);
}
