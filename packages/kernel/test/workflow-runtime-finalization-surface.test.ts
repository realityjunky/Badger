import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import ts from "typescript";

describe("workflow finalization export surface", () => {
  it("keeps the finalization facade exporting the recorded names", () => {
    const file = fileURLToPath(
      new URL("../src/workflow-runtime/finalization.ts", import.meta.url),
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
      "WORKFLOW_FINALIZATION_BOUNDARY_PHASES",
      "WORKFLOW_FINALIZATION_MAX_EVENTS",
      "WORKFLOW_FINALIZATION_MAX_OPERATIONS",
      "WORKFLOW_FINALIZATION_MAX_TEXT_BYTES",
      "WORKFLOW_FINALIZATION_RECEIPT_DIRECTORY",
      "WORKFLOW_FINALIZATION_SCHEMA_VERSION",
      "WORKFLOW_FINALIZATION_TRANSACTION_PATH",
      "WorkflowFinalizationApplyRequest",
      "WorkflowFinalizationApplyResult",
      "WorkflowFinalizationBoundary",
      "WorkflowFinalizationBoundaryPhase",
      "WorkflowFinalizationConflictError",
      "WorkflowFinalizationFault",
      "WorkflowFinalizationFaultSelector",
      "WorkflowFinalizationRecoveryResult",
      "WorkflowFinalizationTransaction",
      "WorkflowFinalizationTransactionPendingError",
      "applyWorkflowFinalization",
      "buildWorkflowFinalizationPreview",
      "clearWorkflowFinalizationFaultForTests",
      "clearWorkflowFinalizationTransaction",
      "hashWorkflowFinalizationRationale",
      "normalizeWorkflowFinalizationDefinition",
      "parseWorkflowFinalizationPendingConfirmation",
      "parseWorkflowFinalizationPreview",
      "parseWorkflowFinalizationReceiptReference",
      "parseWorkflowFinalizationState",
      "parseWorkflowFinalizationTransaction",
      "readWorkflowFinalizationReceipt",
      "readWorkflowFinalizationTransaction",
      "recoverWorkflowFinalization",
      "rollbackWorkflowFinalization",
      "sameWorkflowFinalizationPreview",
      "setWorkflowFinalizationFaultForTests",
      "validateWorkflowFinalizationDefinition",
      "validateWorkflowFinalizationPlanDeclaration",
      "workflowFinalizationReceiptReference",
    ]);
  });
});
