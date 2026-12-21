import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { normalizeWorkflow, standaloneRunDir } from "../src/index.js";
import {
  createWorkflowRuntime,
  type WorkflowRunReport,
} from "../src/workflow-runtime/public.js";

const protocol = normalizeWorkflow({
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
}).protocol;

async function checkReport(
  name: string,
  report: WorkflowRunReport | null,
  runRoot: string,
) {
  const fixture = new URL(
    `./fixtures/run-reports/${name}.json`,
    import.meta.url,
  );
  const expected = JSON.parse(
    await fs.readFile(fixture, "utf8"),
    (key, value) => {
      if (key === "path" && value === "$RUN_ROOT") return runRoot;
      if (key === "path" && value === "$RUN_ROOT/report.txt")
        return path.join(runRoot, "report.txt");
      return value;
    },
  );
  expect(JSON.parse(JSON.stringify(report)), name).toStrictEqual(expected);
}

it("preserves the public Run report through a receipt, recovery and a Decision", async () => {
  const projectRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "badger-run-baseline-"),
  );
  const location = {
    kind: "standalone" as const,
    projectRoot,
    runId: "baseline",
  };
  const runRoot = standaloneRunDir(projectRoot, location.runId);
  const epoch = 1_700_000_000_000;
  vi.useFakeTimers({ toFake: ["Date"] });
  try {
    vi.setSystemTime(epoch);
    const runtime = createWorkflowRuntime();
    expect(await runtime.readReport(location)).toBeNull();
    const started = await runtime.start({ protocol, location });
    await checkReport("started", await runtime.readReport(location), runRoot);

    vi.setSystemTime(epoch + 1000);
    const file = path.join(runRoot, "report.txt");
    await fs.writeFile(file, "Synthetic report.\n");
    await fs.utimes(file, new Date(), new Date());
    const pending = await runtime.submit(location, {
      execution: started.execution,
      runId: started.runId,
      revision: started.revision,
      nodeId: started.currentNode,
      actionId: started.pendingAction!.id,
      status: "succeeded",
      summary: "Report ready.",
      evidence: { summary: "Reviewed inputs." },
    });
    expect(pending.disposition).toBe("await-user");
    const waiting = (await runtime.readReport(location))!;
    await checkReport("awaiting-decision", waiting, runRoot);

    vi.setSystemTime(epoch + 2000);
    const reopened = createWorkflowRuntime();
    const recovered = await reopened.recover(location);
    expect(await reopened.readReport(location)).toStrictEqual(waiting);
    await reopened.submit(location, {
      kind: "decision",
      execution: recovered.execution,
      runId: recovered.runId,
      revision: recovered.revision,
      nodeId: recovered.currentNode,
      actionId: recovered.pendingAction!.id,
      cycleId: recovered.cycleId,
      attemptId: recovered.attemptId,
      choiceId: "yes",
      reviewer: { subject: "example-operator", authorities: ["operator"] },
      rationale: "The report matches the review.",
    });
    const completed = (await reopened.readReport(location))!;
    await checkReport("completed", completed, runRoot);
    expect(
      await reopened.readReport(location, waiting.lastSequence),
    ).toStrictEqual({
      ...completed,
      events: completed.events.slice(waiting.events.length),
    });
    expect(
      await reopened.readReport(location, completed.lastSequence),
    ).toStrictEqual({ ...completed, events: [] });
  } finally {
    vi.useRealTimers();
    await fs.rm(projectRoot, { recursive: true, force: true });
  }
});
