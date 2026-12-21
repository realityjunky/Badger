import { it, expect } from "vitest";
import { existsSync } from "node:fs";
import { normalizeWorkflow } from "../src/workflow/contract.js";
import {
  createWorkflowRuntime,
  parseWorkflowRuntimeReport,
  WORKFLOW_RUNTIME_CAPABILITIES,
} from "../src/workflow-runtime/public.js";
import {
  coverage,
  seeds,
  generatedWorkflow,
  conflictingReports,
} from "./fixtures/conformance.js";
import { reportNames, frozenReport } from "./fixtures/runtime-contract.js";
it("requires executable coverage and invariants for negotiated and protocol capabilities", () => {
  for (const capability of WORKFLOW_RUNTIME_CAPABILITIES)
    expect(coverage[capability]).toBeDefined();
  for (const [fixture, invariant] of Object.values(coverage)) {
    expect(
      existsSync(
        new URL("./workflow-" + fixture + ".test.ts", import.meta.url),
      ),
      fixture,
    ).toBe(true);
    expect(invariant.length).toBeGreaterThan(10);
  }
});
it.each(seeds)(
  "reproduces protocol execution identity for seed %i",
  async (seed) => {
    const runtime = createWorkflowRuntime();
    const input = generatedWorkflow(seed);
    const { protocol } = normalizeWorkflow(input);
    const execution = await runtime.executionIdentity(protocol);
    expect(
      await runtime.executionIdentity(
        normalizeWorkflow(generatedWorkflow(seed)).protocol,
      ),
    ).toEqual(execution);
    expect(protocol.nodes.length).toBeGreaterThanOrEqual(2);
    const duplicate = structuredClone(input);
    duplicate.customNodes.push(duplicate.customNodes[0]);
    expect(() => normalizeWorkflow(duplicate)).toThrow();
  },
);
it.each(reportNames)(
  "rejects conflicting identities on the %s golden report",
  async (stage) => {
    const report = await frozenReport(stage);
    expect(parseWorkflowRuntimeReport(report)).toEqual(report);
    for (const invalid of conflictingReports(report))
      expect(() => parseWorkflowRuntimeReport(invalid)).toThrow();
  },
);
