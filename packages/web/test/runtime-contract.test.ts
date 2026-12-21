import { expect, it } from "vitest";
import { parseRun, type Run } from "../src/api/runs.js";
import { conflictingReports } from "../../kernel/test/fixtures/conformance.js";
import {
  frozenReport,
  reportNames,
} from "../../kernel/test/fixtures/runtime-contract.js";
import { workflowRuntimeContractOffer } from "@realityjunky/badger/workflow-runtime";

it.each(reportNames)(
  "reads the %s Run from a versioned or older mirror",
  async (name) => {
    const report = await frozenReport(name);
    const run: Run = {
      ...report,
      id: "registration",
      workflowId: "w",
      publicationId: "p",
      packageHash: "a".repeat(64),
      personId: "operator",
      personName: "Operator",
      localRunId: report.continuation.runId,
      hostLabel: "local",
      agentHost: "agent",
      testRun: true,
      createdAt: report.events[0].timestamp,
      updatedAt: report.events.at(-1)!.timestamp,
      needsRecovery: false,
      integrityFindings: [],
      recovery: null,
      execution: report.projection.execution,
    };
    expect(parseRun(run)).toStrictEqual(run);
    const versioned = { ...run, runtimeContract: workflowRuntimeContractOffer };
    expect(parseRun(versioned)).toStrictEqual(versioned);
    for (const conflict of conflictingReports(report))
      expect(() => parseRun({ ...versioned, ...conflict })).toThrow();
    expect(() =>
      parseRun({
        ...versioned,
        execution: {
          ...report.projection.execution,
          packageHash: "b".repeat(64),
        },
      }),
    ).toThrow();
    expect(() =>
      parseRun({
        ...versioned,
        projection: {
          ...report.projection,
          evidence: { large: { value: "x".repeat(1024 * 1024) } },
        },
      }),
    ).toThrow();
    expect(() =>
      parseRun({ ...versioned, events: report.events.slice(1) }),
    ).toThrow();
    expect(
      parseRun({ ...versioned, events: report.events.slice(1) }, 1),
    ).toBeDefined();
    expect(() =>
      parseRun({
        ...versioned,
        runtimeContract: {
          ...workflowRuntimeContractOffer,
          contractVersion: 2,
        },
      }),
    ).toThrow();
    expect(() =>
      parseRun({
        ...versioned,
        continuation: { ...report.continuation, revision: -1 },
      }),
    ).toThrow();
  },
);
