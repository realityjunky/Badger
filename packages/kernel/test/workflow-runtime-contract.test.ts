import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import { standaloneRunDir } from "../src/engine/standalone-run.js";
import {
  createWorkflowRuntime,
  workflowRuntimeMigrationHash,
  parseWorkflowRuntimeRecoveryNotice,
  parseWorkflowRuntimeRecoveryQueue,
  parseWorkflowRuntimeReport,
  parseWorkflowRuntimeStartRequirements,
  parseWorkflowRuntimeTrajectoryPage,
  parseWorkflowRuntimeContinuation,
  parseWorkflowRuntimePendingAction,
  negotiateWorkflowRuntimeContract,
  redactWorkflowRuntimeContract,
  workflowRuntimeReportEnvelope,
  workflowRuntimeJsonSchema,
  type WorkflowRuntimeCompatibilityPolicy,
} from "../src/workflow-runtime/public.js";
import {
  baselinePin,
  baselineProtocol,
  reportNames,
  frozenReport,
} from "./fixtures/runtime-contract.js";

it.each(reportNames)(
  "reads the original %s report losslessly through both wire versions",
  async (name) => {
    const raw = await frozenReport(name);
    const parsed = parseWorkflowRuntimeReport(raw);
    expect(parsed).toStrictEqual(raw);
    expect(
      parseWorkflowRuntimeReport(workflowRuntimeReportEnvelope(raw)),
    ).toStrictEqual(raw);
    expect(parseWorkflowRuntimeContinuation(raw.continuation)).toStrictEqual(
      raw.continuation,
    );
    if (raw.continuation.pendingAction)
      expect(
        parseWorkflowRuntimePendingAction(raw.continuation.pendingAction),
      ).toStrictEqual(raw.continuation.pendingAction);
    parsed.projection.execution.packageHash = "changed";
    expect(raw.projection.execution.packageHash).toBe(
      raw.continuation.execution.packageHash,
    );
    const { lastSequence, events } = raw;
    const page = {
      runId: "baseline",
      lastSequence,
      afterSequence: 1,
      events: events.slice(1),
    };
    expect(parseWorkflowRuntimeTrajectoryPage(page)).toEqual(page);
    expect(() =>
      parseWorkflowRuntimeTrajectoryPage({ ...page, afterSequence: 0 }),
    ).toThrow();
    expect(
      parseWorkflowRuntimeReport(
        { ...raw, events: [] },
        { afterSequence: lastSequence },
      ).events,
    ).toEqual([]);
  },
);

it("rejects malformed, mismatched, oversized and stale observations including empty pages", async () => {
  const report = await frozenReport("completed");
  const { projection, continuation, events } = report;
  const header = workflowRuntimeReportEnvelope(report);
  for (const value of [
    { ...header, contractVersion: 2 },
    { ...header, capabilities: [] },
    { ...header, capabilities: [...header.capabilities, "unknown"] },
    { ...report, unexpected: 1 },
    { ...report, events: [], projection: { ...projection, runId: "another" } },
    { ...report, projection: { ...projection, disposition: "continue" } },
    { ...report, continuation: { ...continuation, revision: 0 } },
    {
      ...report,
      continuation: {
        ...continuation,
        execution: { ...continuation.execution, runtimeBuildId: "partial" },
      },
    },
    { ...report, continuation: { ...continuation, visits: [{}] } },
    {
      ...report,
      projection: {
        ...projection,
        evidence: { large: { text: "x".repeat(1024 * 1024) } },
      },
    },
    {
      ...report,
      projection: {
        ...projection,
        decisionReceipts: [{ ...projection.decisionReceipts[0], revision: 90 }],
      },
    },
    { ...report, events: [events[0], events[3]] },
    { ...report, events: [...events, events[4]] },
    {
      ...report,
      events: [
        {
          ...events[0],
          data: {
            runtimeIdentity: {
              ...projection.execution,
              packageHash: "0".repeat(64),
            },
          },
        },
        ...events.slice(1),
      ],
    },
  ])
    expect(() => parseWorkflowRuntimeReport(value)).toThrow();
  expect(() =>
    parseWorkflowRuntimeReport(report, { minimumRevision: 3 }),
  ).toThrow();
  expect(() =>
    parseWorkflowRuntimeReport(report, { afterSequence: 1 }),
  ).toThrow();
  const redacted = JSON.stringify(redactWorkflowRuntimeContract(report));
  for (const secret of [
    "example-operator",
    "$RUN_ROOT",
    "Reviewed inputs",
    "matches the review",
  ])
    expect(redacted).not.toContain(secret);
  expect(JSON.stringify(workflowRuntimeJsonSchema("report"))).toContain(
    "findingSummary",
  );
});

it("negotiates required capabilities and checks start and recovery bounds", () => {
  expect(
    negotiateWorkflowRuntimeContract(
      { contractVersion: 1, capabilities: ["reports", "future"] },
      ["reports"],
    ),
  ).toMatchObject({ compatible: true, capabilities: ["reports"] });
  expect(
    negotiateWorkflowRuntimeContract({
      contractVersion: 1,
      capabilities: ["reports"],
    }),
  ).toMatchObject({ compatible: false });
  expect(
    negotiateWorkflowRuntimeContract({
      contractVersion: 2,
      capabilities: ["reports"],
    }),
  ).toMatchObject({ compatible: false });
  expect(() =>
    parseWorkflowRuntimeStartRequirements({
      externalRoots: [],
      entryPoints: [{ id: "later", minSources: 3, maxSources: 1 }],
    }),
  ).toThrow();
  expect(() =>
    parseWorkflowRuntimeRecoveryNotice({
      required: false,
      requestId: "notice",
    }),
  ).toThrow();
  expect(() =>
    parseWorkflowRuntimeRecoveryQueue({ required: true, requests: [] }),
  ).toThrow();
  expect(() =>
    parseWorkflowRuntimeRecoveryQueue({
      required: false,
      requests: Array(65).fill({ requestId: "id", noticeId: null }),
    }),
  ).toThrow();
});

it.each(["manual", "standalone"] as const)(
  "fences every %s mutation and preserves the accepted identity across an upgrade",
  async (kind) => {
    const projectRoot = await fs.mkdtemp(
      path.join(os.tmpdir(), "badger-compatibility-"),
    );
    const runId = "baseline";
    const runRoot =
      kind === "standalone"
        ? standaloneRunDir(projectRoot, runId)
        : path.join(projectRoot, "manual");
    const location =
      kind === "standalone" ? { kind, projectRoot, runId } : { kind, runRoot };
    const configured = (
      compatibilityPolicy: WorkflowRuntimeCompatibilityPolicy,
    ) => createWorkflowRuntime(undefined, { compatibilityPolicy });
    const runtime = createWorkflowRuntime();
    const refused = {
      finding: { code: "runtime-incompatible", requiredAction: "stop" },
    };
    try {
      const drain = configured({ mode: "drain" });
      const start =
        kind === "standalone"
          ? {
              protocol: baselineProtocol,
              location: { kind, projectRoot, runId },
            }
          : { protocol: baselineProtocol, runRoot, runId };
      await expect(drain.start(start)).rejects.toMatchObject(refused);
      await expect(fs.stat(runRoot)).rejects.toMatchObject({ code: "ENOENT" });
      const current = await runtime.start(start);
      expect(current.execution).toMatchObject(baselinePin);
      expect(await drain.resume(location)).toEqual(current);
      await expect(
        configured({ mode: "refuse" }).recover(location),
      ).rejects.toMatchObject(refused);
      const statePath = path.join(runRoot, ".badger/run-state.json");
      const state = JSON.parse(await fs.readFile(statePath, "utf8"));
      const trajectoryPath = path.join(runRoot, state.trajectoryRef);
      const original = await fs.readFile(trajectoryPath, "utf8");
      const useIdentity = async (execution: typeof current.execution) => {
        await fs.writeFile(
          statePath,
          JSON.stringify({ ...state, runtimeIdentity: execution }),
        );
        await fs.writeFile(
          trajectoryPath,
          original.replace(/^.+/u, (line) => {
            const event = JSON.parse(line);
            event.data.runtimeIdentity = execution;
            return JSON.stringify(event);
          }),
        );
      };
      const old = { ...current.execution, runtimeBuildId: "prior-build" };
      await fs.writeFile(
        statePath,
        JSON.stringify({
          ...state,
          runtimeIdentity: (await frozenReport("started")).projection.execution,
        }),
      );
      await expect(runtime.resume(location)).rejects.toMatchObject(refused);
      await useIdentity(old);
      const before = await fs.readFile(statePath, "utf8");
      const eventsBefore = await fs.readFile(trajectoryPath, "utf8");
      const submit = {
        execution: old,
        runId,
        actionId: current.pendingAction!.id,
        revision: 0,
        nodeId: "produce",
        status: "succeeded" as const,
        summary: "Prepared.",
        evidence: { summary: "Reviewed." },
      };
      await expect(runtime.resume(location)).rejects.toMatchObject(refused);
      await expect(runtime.submit(location, submit)).rejects.toMatchObject(
        refused,
      );
      await expect(runtime.recover(location)).rejects.toMatchObject(refused);
      await expect(drain.resume(location)).rejects.toMatchObject(refused);
      await expect(
        configured({
          mode: "migrate",
          migration: {
            confirmed: true,
            confirmationHash: workflowRuntimeMigrationHash("other", old),
          },
        }).resume(location),
      ).rejects.toMatchObject(refused);
      expect(await fs.readFile(statePath, "utf8")).toEqual(before);
      expect(await fs.readFile(trajectoryPath, "utf8")).toEqual(eventsBefore);
      const compatible = configured({
        mode: "resume",
        acceptedRuntimeBuildIds: ["prior-build"],
      });
      expect((await compatible.resume(location)).execution).toEqual(old);
      await expect(
        compatible.submit(location, { ...submit, revision: 1 }),
      ).rejects.toThrow(/revision/);
      await expect(
        compatible.submit(location, { ...submit, runId: "other" }),
      ).rejects.toThrow(/runId/);
      expect(await fs.readFile(statePath, "utf8")).toEqual(before);
      const migrating = configured({
        mode: "migrate",
        migration: {
          confirmed: true,
          confirmationHash: workflowRuntimeMigrationHash(runId, old),
        },
      });
      expect((await migrating.recover(location)).execution).toEqual(old);
      await fs.writeFile(
        path.join(runRoot, "report.txt"),
        "Synthetic report.\n",
      );
      expect((await migrating.submit(location, submit)).revision).toBe(1);
      expect(
        (await runtime.readReport(location))!.projection.execution,
      ).toEqual(old);
    } finally {
      await fs.rm(projectRoot, { recursive: true, force: true });
    }
  },
);

it("resumes a pre-contract Run without silently stamping it", async () => {
  const runRoot = await fs.mkdtemp(path.join(os.tmpdir(), "badger-p0-replay-"));
  try {
    await createWorkflowRuntime().start({
      protocol: baselineProtocol,
      runRoot,
      runId: "baseline",
    });
    const legacy = await frozenReport("started", runRoot);
    const statePath = path.join(runRoot, ".badger/run-state.json");
    const state = JSON.parse(await fs.readFile(statePath, "utf8"));
    const original = await frozenReport("started");
    state.runtimeIdentity = original.projection.execution;
    await fs.writeFile(statePath, JSON.stringify(state));
    await fs.writeFile(
      path.join(runRoot, state.trajectoryRef),
      original.events.map((event) => JSON.stringify(event)).join("\n") + "\n",
    );
    await expect(
      createWorkflowRuntime(undefined, {
        compatibilityPolicy: { mode: "resume", allowLegacy: false },
      }).recover(runRoot),
    ).rejects.toMatchObject({ finding: { code: "runtime-incompatible" } });
    const resumed = await createWorkflowRuntime().resume(runRoot);
    expect(resumed.execution).toStrictEqual(original.continuation.execution);
    expect(resumed.pendingAction).toStrictEqual(
      legacy.continuation.pendingAction,
    );
  } finally {
    await fs.rm(runRoot, { recursive: true, force: true });
  }
});
