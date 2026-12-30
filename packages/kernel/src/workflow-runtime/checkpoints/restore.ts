import type { RuntimeIdentity, TrajectoryEvent } from "../../engine/types.js";
import type { WorkflowDurabilityProfile } from "../../types.js";
import { sha256 } from "../../util.js";
import {
  TRAJECTORY_PATH,
  TRANSITION_JOURNAL_PATH,
  contentPathFor,
  parseTrajectory,
  type WorkflowCheckpointInspection,
  type WorkflowCheckpointMaterialReference,
  type WorkflowCheckpointRecoveryJournalRecord,
  type WorkflowCheckpointRecoveryResult,
  type WorkflowCheckpointVerification,
} from "./schema.js";
import { contentIdentity, identityOf, invokeFault } from "./shared.js";
import {
  maxBytesForPath,
  readMaterial,
  readRaw,
  readWorkflowCheckpointIndex,
} from "./store.js";
import { publishContent } from "./capture.js";
import {
  readWorkflowCheckpointRecoveryJournal,
  recoveryJournalFor,
  settleRecoveryJournal,
  writeRecoveryJournal,
} from "./recovery.js";
import { verifyWorkflowCheckpointCandidate } from "./verify.js";

export { verifyWorkflowCheckpointCandidate };

export async function inspectWorkflowCheckpointCandidates(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  options: { expectedRunId?: string; expectedExecution?: RuntimeIdentity } = {},
): Promise<WorkflowCheckpointInspection[]> {
  const index = await readWorkflowCheckpointIndex(runRoot, profile);
  if (!index) return [];
  const expectedRunId = options.expectedRunId ?? index.runId;
  if (index.runId !== expectedRunId) {
    throw new Error("Workflow checkpoint index Run identity is invalid");
  }
  return Promise.all(
    index.records.map(async (entry) => {
      try {
        return {
          entry,
          verification: await verifyWorkflowCheckpointCandidate(
            runRoot,
            profile,
            entry,
            { ...options, expectedRunId },
          ),
        };
      } catch (error) {
        return {
          entry,
          error: error instanceof Error ? error.message : String(error),
        };
      }
    }),
  );
}

async function proveNoLaterTrajectory(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  candidate: WorkflowCheckpointVerification,
): Promise<void> {
  const transitionJournal = await readRaw(
    runRoot,
    TRANSITION_JOURNAL_PATH,
    profile.bounds.transitionJournalBytes ?? profile.bounds.runStateBytes,
    "Workflow transition journal",
  );
  if (transitionJournal !== null) {
    throw new Error("Workflow checkpoint history is ambiguous");
  }
  const current = await readRaw(
    runRoot,
    candidate.record.trajectory.path,
    profile.bounds.trajectoryBytes,
    "Workflow checkpoint current trajectory",
  );
  if (
    current === null ||
    current !== candidate.contents.trajectory ||
    Buffer.byteLength(current, "utf8") !== candidate.manifest.trajectory.offset
  ) {
    throw new Error("Workflow checkpoint history is ambiguous");
  }
}

export async function restoreWorkflowCheckpoint(
  runRoot: string,
  profile: WorkflowDurabilityProfile,
  candidate: WorkflowCheckpointVerification,
): Promise<WorkflowCheckpointRecoveryResult> {
  const existing = await readWorkflowCheckpointRecoveryJournal(
    runRoot,
    profile,
  );
  if (existing) return settleRecoveryJournal(runRoot, profile, existing);
  await proveNoLaterTrajectory(runRoot, profile, candidate);
  const paths = [
    candidate.record.state,
    candidate.record.pendingAction,
    candidate.record.context,
    candidate.record.artifacts,
  ];
  const trajectoryEvent: TrajectoryEvent = {
    sequence:
      parseTrajectory(candidate.contents.trajectory, candidate.state.runId)
        .length + 1,
    timestamp: new Date().toISOString(),
    type: "recovery_reconciled",
    runId: candidate.state.runId,
    data: {
      kind: "workflow-checkpoint-restored",
      checkpointRecordHash: candidate.entry.recordHash,
      revision: candidate.manifest.revision,
      paths: [...paths.map((reference) => reference.path), TRAJECTORY_PATH],
    },
  };
  const nextTrajectory = `${candidate.contents.trajectory}${JSON.stringify(trajectoryEvent)}\n`;
  const trajectoryReference: WorkflowCheckpointMaterialReference = {
    path: candidate.record.trajectory.path,
    contentPath: contentPathFor(sha256(Buffer.from(nextTrajectory, "utf8"))),
    ...contentIdentity(nextTrajectory),
  };
  await publishContent(
    runRoot,
    trajectoryReference,
    nextTrajectory,
    profile.bounds.trajectoryBytes,
  );
  const records: WorkflowCheckpointRecoveryJournalRecord[] = [];
  for (const reference of [...paths, candidate.record.trajectory]) {
    const current = await readMaterial(
      runRoot,
      reference.path,
      maxBytesForPath(profile, reference.path),
      `Workflow checkpoint current record ${reference.path}`,
    );
    const intended =
      reference.path === TRAJECTORY_PATH ? trajectoryReference : reference;
    records.push({
      path: reference.path,
      previous: current.identity,
      intended: identityOf(intended),
      contentPath: intended.contentPath,
    });
  }
  const journal = recoveryJournalFor(
    candidate.state.runId,
    candidate.identity,
    candidate.entry.recordHash,
    records,
    trajectoryEvent,
  );
  await writeRecoveryJournal(runRoot, profile, journal, true);
  await invokeFault({ phase: "checkpoint-recovery-journal-prepared" });
  return settleRecoveryJournal(runRoot, profile, journal);
}
