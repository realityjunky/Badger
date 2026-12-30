import { describe, expect, it } from "vitest";
import { fileURLToPath } from "node:url";
import ts from "typescript";

describe("authoring lifecycle export surface", () => {
  it("keeps the lifecycle facade exporting the recorded names", () => {
    const file = fileURLToPath(
      new URL("../src/authoring/lifecycle.ts", import.meta.url),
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
      "AUTHORING_GENERATOR_CONTRACT_VERSION",
      "AUTHORING_INPUT_LIMIT_BYTES",
      "AUTHORING_OUTPUT_LIMIT_BYTES",
      "AuthoringAssemblyReviewError",
      "AuthoringRevisionConflictError",
      "AuthoringSessionGateway",
      "MAX_ARTIFACT_BYTES",
      "assemblePackage",
      "authoringContentScaffold",
      "authoringFragmentPath",
      "authoringPlanPath",
      "authoringReadiness",
      "authoringRecordsPath",
      "authoringSessionDecision",
      "authoringSessionGateway",
      "authoringSessionIdentity",
      "authoringSessionPath",
      "authoringWriteGate",
      "createAuthoringSession",
      "hashAuthoringSessionInput",
      "initializeAuthoringSession",
      "inspectAuthoringSessionLock",
      "invalidateAuthoringSession",
      "readAuthoringPlan",
      "readAuthoringSession",
      "readAuthoringStatus",
      "recordAuthoring",
      "recordAuthoringFile",
      "validateAuthoringLaneOutput",
      "validateAuthoringRecord",
    ]);
  });
});
