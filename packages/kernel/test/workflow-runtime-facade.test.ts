import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

// Captured from the built ./workflow-runtime entry before the facade split
// (index.ts was 8,147 lines); the split moved the declarations into modules
// and the facade must keep every one of these names.
const RUNTIME_EXPORT_NAMES = [
  "createWorkflowRuntime",
  "inspectWorkflowRun",
  "listWorkflowRuns",
  "prepareWorkflowGateAnswer",
  "previewPhaseHandoff",
  "previewWorkflowFinalization",
  "projectWorkflowHandoff",
  "projectWorkflowState",
  "readWorkflowRunReport",
  "recoverWorkflowRun",
  "reopenWorkflowStage",
  "requestWorkflowUpstreamReview",
  "resumeWorkflowRun",
  "startWorkflowRun",
  "submitWorkflowRun",
  "validateWorkflowMachineVerification",
  "validateWorkflowSubmission",
  "verifyLocalCheckerResult",
  "verifyWorkflowProtocol",
  "withCheckedLocalModule",
  "withLocalReturnBudget",
  "workflowGateBinding",
  "workflowGatePolicy",
  "workflowRuntimeContractOffer",
  "workflowRuntimeExecutionMatches",
  "workflowRuntimeReportEnvelope",
  "writeWorkflowStateProjection",
];

describe("workflow runtime facade", () => {
  const root = fileURLToPath(new URL("..", import.meta.url));
  const directory = join(root, "src/workflow-runtime");

  it("exports the pre-split runtime names", async () => {
    const runtime = await import("../src/workflow-runtime/index.js");
    expect(Object.keys(runtime).sort()).toEqual(RUNTIME_EXPORT_NAMES);
  });

  it("leaves every other runtime module independent of index.js", () => {
    const importPattern = /\bfrom\s+"\.\/index\.js"|import\(\s*"\.\/index\.js"/;
    const offenders = readdirSync(directory)
      .filter((name) => name.endsWith(".ts") && name !== "index.ts")
      .filter((name) =>
        importPattern.test(readFileSync(join(directory, name), "utf8")),
      );
    expect(offenders).toEqual([]);
  });
});
