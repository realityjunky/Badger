import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import ts from "typescript";

describe("findings export surface", () => {
  it("keeps the findings facade exporting the recorded names", () => {
    const file = fileURLToPath(new URL("../src/findings.ts", import.meta.url));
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
      "FindingRow",
      "FindingWorkContext",
      "Observation",
      "acceptFindingResult",
      "checkedDisposition",
      "dispatchFindingWork",
      "findingAssignmentCurrent",
      "findingCommand",
      "findingGate",
      "findingHandoff",
      "findingSummary",
      "indexFindingReports",
      "readFindings",
      "recordFindingResponse",
      "validateFindingResult",
      "writeWorkingFiles",
    ]);
  });
});
