import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it, vi } from "vitest";
import { standaloneRunDir } from "../src/index.js";
import {
  createWorkflowRuntime,
  type WorkflowRunReport,
} from "../src/workflow-runtime/public.js";

import {
  baselineProtocol as protocol,
  frozenReport,
  type reportNames,
} from "./fixtures/runtime-contract.js";
async function checkReport(
  name: (typeof reportNames)[number],
  report: WorkflowRunReport | null,
  runRoot: string,
) {
  const expected = await frozenReport(name, runRoot);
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
