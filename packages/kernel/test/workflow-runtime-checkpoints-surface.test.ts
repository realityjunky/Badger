import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import ts from "typescript";

describe("workflow checkpoint export surface", () => {
  it("keeps the checkpoints facade exporting the recorded names", () => {
    const file = fileURLToPath(
      new URL("../src/workflow-runtime/checkpoints.ts", import.meta.url),
    );
    const program = ts.createProgram([file], {
      module: ts.ModuleKind.NodeNext,
      moduleResolution: ts.ModuleResolutionKind.NodeNext,
      skipLibCheck: true,
      types: [],
    });
    const checker = program.getTypeChecker();
    const source = program.getSourceFile(file);
    const module = source && checker.getSymbolAtLocation(source);
    if (!module) throw new Error("Cannot inspect " + file);
    expect(
      checker
        .getExportsOfModule(module)
        .map((symbol) => symbol.name)
        .sort(),
    ).toEqual([
      "WORKFLOW_CHECKPOINT_CONTENT_DIRECTORY",
      "WORKFLOW_CHECKPOINT_DIRECTORY",
      "WORKFLOW_CHECKPOINT_INDEX_PATH",
      "WORKFLOW_CHECKPOINT_MANIFEST_DIRECTORY",
      "WORKFLOW_CHECKPOINT_RECORD_DIRECTORY",
      "WORKFLOW_CHECKPOINT_RECOVERY_JOURNAL_PATH",
      "WORKFLOW_CHECKPOINT_RECOVERY_SCHEMA_VERSION",
      "WORKFLOW_CHECKPOINT_SCHEMA_VERSION",
      "WorkflowCheckpointArtifactVersionReference",
      "WorkflowCheckpointIndex",
      "WorkflowCheckpointIndexEntry",
      "WorkflowCheckpointInspection",
      "WorkflowCheckpointManifest",
      "WorkflowCheckpointMaterialIdentity",
      "WorkflowCheckpointMaterialReference",
      "WorkflowCheckpointPendingActionIdentity",
      "WorkflowCheckpointRecord",
      "WorkflowCheckpointRecoveryJournal",
      "WorkflowCheckpointRecoveryJournalRecord",
      "WorkflowCheckpointRecoveryResult",
      "WorkflowCheckpointTrajectoryIdentity",
      "WorkflowCheckpointVerification",
      "clearWorkflowCheckpointFaultForTests",
      "createWorkflowCheckpoint",
      "inspectWorkflowCheckpointCandidates",
      "readWorkflowCheckpointIdentity",
      "readWorkflowCheckpointIndex",
      "readWorkflowCheckpointManifest",
      "readWorkflowCheckpointRecord",
      "readWorkflowCheckpointRecoveryJournal",
      "recoverWorkflowCheckpoint",
      "restoreWorkflowCheckpoint",
      "setWorkflowCheckpointFaultForTests",
      "verifyWorkflowCheckpointCandidate",
      "verifyWorkflowCheckpointHead",
    ]);
  });
});
