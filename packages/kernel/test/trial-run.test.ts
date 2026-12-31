import { describe, expect, it } from "vitest";
import { createHash } from "node:crypto";
import {
  TRIAL_RUN_BOUNDS,
  trialFixtureSchema,
  trialRunReportHash,
  trialRunReportSchema,
  validateTrialRunReport,
  type TrialRunReport,
} from "../src/index.js";
import {
  trialRunReportSchema as operationsTrialRunReportSchema,
  validateTrialRunReport as operationsValidateTrialRunReport,
} from "../src/operations.js";
import { canonicalJson } from "../src/canonical-json.js";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");

function report(): TrialRunReport {
  const unsigned: Omit<TrialRunReport, "reportHash"> = {
    schema: 1,
    workflow: { name: "trial-workflow", packageHash: digest("package") },
    host: "claude",
    fixtureHash: digest("fixture"),
    agent: {
      argv: ["claude", "-p", "{prompt}"],
      exitCode: 0,
      timedOut: false,
      startedAt: "2026-12-30T00:00:00.000Z",
      endedAt: "2026-12-30T00:01:00.000Z",
    },
    run: {
      runId: "run-1",
      status: "completed",
      nodesVisited: ["prepare"],
      trajectorySha256: digest("trajectory"),
    },
    artifacts: [
      { path: "outputs/report.md", sha256: digest("report"), size: 12 },
    ],
    expectations: [{ id: "report", pass: true, observed: "exists" }],
    transcript: {
      path: "transcript.log",
      sha256: digest("transcript"),
      bytes: 1234,
      truncated: false,
    },
  };
  return { ...unsigned, reportHash: trialRunReportHash(unsigned) };
}

describe("trial run report schema", () => {
  it("validates a schema 1 report and exports it from the package and operations contract", () => {
    const value = report();
    expect(trialRunReportSchema.parse(value)).toEqual(value);
    expect(validateTrialRunReport(value)).toEqual(value);
    expect(operationsTrialRunReportSchema.parse(value)).toEqual(value);
    expect(operationsValidateTrialRunReport(value)).toEqual(value);
    expect(TRIAL_RUN_BOUNDS.transcriptStreamBytes).toBe(2 * 1024 * 1024);
    expect(TRIAL_RUN_BOUNDS.artifacts).toBe(256);
    expect(TRIAL_RUN_BOUNDS.expectations).toBe(256);
    expect(TRIAL_RUN_BOUNDS.textBytes).toBe(64 * 1024);
  });

  it("hashes the canonical JSON without reportHash independent of key order", () => {
    const value = report();
    const { reportHash, ...unsigned } = value;
    expect(reportHash).toBe(
      createHash("sha256").update(canonicalJson(unsigned)).digest("hex"),
    );
    const reordered = Object.fromEntries(Object.entries(unsigned).reverse());
    expect(trialRunReportHash(reordered)).toBe(reportHash);
    expect(
      trialRunReportHash({ ...unsigned, reportHash: "0".repeat(64) }),
    ).toBe(reportHash);
  });

  it("refuses a report whose reportHash does not match", () => {
    const value = {
      ...report(),
      reportHash: "0".repeat(64),
    };
    expect(() => validateTrialRunReport(value)).toThrow(/report hash/u);
  });

  it("refuses out-of-bounds and unknown fields", () => {
    const value = report();
    const huge = "x".repeat(TRIAL_RUN_BOUNDS.textBytes + 1);
    expect(() =>
      validateTrialRunReport({
        ...value,
        expectations: [{ id: "report", pass: true, observed: huge }],
      }),
    ).toThrow();
    expect(() =>
      trialRunReportSchema.parse({
        ...value,
        artifacts: Array.from({ length: 257 }, (_, index) => ({
          path: `outputs/${index}.txt`,
          sha256: digest(String(index)),
          size: 0,
        })),
      }),
    ).toThrow();
    expect(() =>
      trialRunReportSchema.parse({
        ...value,
        expectations: Array.from({ length: 257 }, (_, index) => ({
          id: `check-${index}`,
          pass: true,
          observed: "ok",
        })),
      }),
    ).toThrow();
    expect(() =>
      trialRunReportSchema.parse({
        ...value,
        agent: { ...value.agent, argv: [huge] },
      }),
    ).toThrow();
    expect(() =>
      trialRunReportSchema.parse({ ...value, extra: true }),
    ).toThrow();
    expect(() =>
      trialRunReportSchema.parse({
        ...value,
        workflow: { ...value.workflow, packageHash: "nope" },
      }),
    ).toThrow();
  });

  it("accepts a report without a recorded Run and with a timed-out agent", () => {
    const unsigned: Omit<TrialRunReport, "reportHash"> = {
      ...report(),
      agent: {
        argv: ["agent"],
        exitCode: null,
        timedOut: true,
        startedAt: "2026-12-30T00:00:00.000Z",
        endedAt: "2026-12-30T00:01:00.000Z",
      },
      run: null,
      artifacts: [],
      expectations: [],
    };
    const value = { ...unsigned, reportHash: trialRunReportHash(unsigned) };
    expect(validateTrialRunReport(value).run).toBeNull();
    expect(validateTrialRunReport(value).agent.exitCode).toBeNull();
  });
});

describe("trial fixture schema", () => {
  it("validates a schema 1 fixture with every expectation type", () => {
    const fixture = trialFixtureSchema.parse({
      schema: 1,
      description: "Synthetic quarterly report review",
      expectations: [
        { id: "report", type: "file-exists", path: "outputs/report.md" },
        {
          id: "verdict",
          type: "text-contains",
          path: "outputs/report.md",
          value: "PASS",
        },
        {
          id: "exact",
          type: "file-sha256",
          path: "outputs/table.csv",
          value: digest("table"),
        },
      ],
      timeoutSeconds: 600,
    });
    expect(fixture.expectations.map((entry) => entry.type)).toEqual([
      "file-exists",
      "text-contains",
      "file-sha256",
    ]);
  });

  it("refuses unsupported expectations, invalid hashes, and excessive lists", () => {
    expect(() =>
      trialFixtureSchema.parse({
        schema: 1,
        expectations: [{ id: "x", type: "unknown", path: "outputs/x" }],
      }),
    ).toThrow();
    expect(() =>
      trialFixtureSchema.parse({
        schema: 1,
        expectations: [
          {
            id: "x",
            type: "file-sha256",
            path: "outputs/x",
            value: "short",
          },
        ],
      }),
    ).toThrow();
    expect(() =>
      trialFixtureSchema.parse({
        schema: 1,
        expectations: [],
        timeoutSeconds: 0,
      }),
    ).toThrow();
    expect(() =>
      trialFixtureSchema.parse({
        schema: 1,
        expectations: Array.from({ length: 257 }, (_, index) => ({
          id: `check-${index}`,
          type: "file-exists",
          path: `outputs/${index}.txt`,
        })),
      }),
    ).toThrow();
  });
});
