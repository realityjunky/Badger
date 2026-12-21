import { promises as fs } from "node:fs";
import path from "node:path";
import {
  normalizeWorkflow,
  type WorkflowRunReport,
  type WorkflowInput,
} from "@realityjunky/badger";

export const baselineInput: WorkflowInput = {
  kind: "workflow-kernel",
  name: "report-baseline",
  goal: "Review a synthetic report.",
  capabilities: {
    version: 3,
    features: ["conditional-routing", "revisioned-attempts"],
  },
  customNodes: [
    {
      id: "produce",
      label: "Produce",
      kind: "action",
      responsibility: "Write a synthetic report.",
      implementation: {
        skill: "producer",
        operation: "default",
        scope: "main",
      },
      operations: ["require", "augment", "disable"],
      outputSchemas: ["report.v1"],
      guardrails: [],
    },
    {
      id: "review",
      label: "Review",
      kind: "decision",
      responsibility: "Decide whether to release the report.",
      implementation: {
        skill: "reviewer",
        operation: "default",
        scope: "main",
      },
      operations: ["require", "augment", "disable"],
      outputSchemas: [],
      guardrails: [],
      decision: {
        id: "release",
        question: "Release the report?",
        choices: [{ id: "yes", label: "Release", to: null }],
        reviewer: { authorities: ["operator"] },
        rationale: { required: true },
      },
    },
  ],
  routing: {
    transitions: [{ from: "produce", to: "review", condition: "success" }],
  },
  outputSchemas: [
    {
      id: "report.v1",
      description: "Synthetic report.",
      artifacts: [
        {
          id: "report",
          kind: "file",
          paths: ["report.txt"],
          required: true,
          validations: ["artifact-exists"],
          verification: "receipt",
        },
      ],
      evidence: [{ id: "summary", required: true }],
    },
  ],
};

export const baselineProtocol = normalizeWorkflow(baselineInput).protocol;
export const reportNames = [
  "started",
  "awaiting-decision",
  "completed",
] as const;
export const baselinePin = {
  runtimeBuildId: "badger-runtime-0.1.2+contract.1",
  runtimeContractVersion: 1,
  protocolSchemaVersion: 1,
  packageSchemaVersion: 1,
  compatibilityPolicy: "pinned-v1",
} as const;

export async function frozenReport(
  name: (typeof reportNames)[number],
  runRoot?: string,
): Promise<WorkflowRunReport> {
  const fixture = new URL(`./run-reports/${name}.json`, import.meta.url);
  const report: WorkflowRunReport = JSON.parse(
    await fs.readFile(fixture, "utf8"),
    (key, value) => {
      if (runRoot && key === "path" && value === "$RUN_ROOT") return runRoot;
      if (runRoot && key === "path" && value === "$RUN_ROOT/report.txt")
        return path.join(runRoot, "report.txt");
      return value;
    },
  );
  if (runRoot)
    for (const identity of [
      report.projection.execution,
      report.continuation.execution,
      report.events[0].data.runtimeIdentity,
    ])
      Object.assign(identity as object, baselinePin);
  return report;
}
