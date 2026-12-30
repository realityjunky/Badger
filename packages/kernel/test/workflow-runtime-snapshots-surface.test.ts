import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import ts from "typescript";

describe("workflow runtime snapshots export surface", () => {
  it("keeps the snapshots facade exporting the recorded names", () => {
    const file = fileURLToPath(
      new URL("../src/workflow-runtime/snapshots.ts", import.meta.url),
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
      "CaptureWorkflowContentSnapshotOptions",
      "StageWorkflowContentSnapshotOptions",
      "WORKFLOW_CONTENT_SNAPSHOT_DEFAULT_LIMITS",
      "WORKFLOW_CONTENT_SNAPSHOT_DIRECTORY",
      "WORKFLOW_CONTENT_SNAPSHOT_POLICY_SCHEMA_VERSION",
      "WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION",
      "WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION",
      "WorkflowContentSnapshotError",
      "WorkflowContentSnapshotHooks",
      "WorkflowContentSnapshotPolicyInput",
      "captureWorkflowContentSnapshot",
      "compileWorkflowContentSnapshotPattern",
      "createWorkflowContentSnapshotPolicy",
      "hashWorkflowContentSnapshot",
      "parseWorkflowContentSnapshotManifest",
      "parseWorkflowContentSnapshotPolicy",
      "parseWorkflowContentSnapshotReference",
      "readWorkflowContentSnapshot",
      "stageWorkflowContentSnapshot",
      "workflowContentSnapshotFindings",
    ]);
  });
});
