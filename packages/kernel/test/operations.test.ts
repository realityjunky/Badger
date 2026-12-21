import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { createHash } from "node:crypto";
import { createWorkflowRuntime } from "../src/workflow-runtime/public.js";
import {
  runtimeOperations,
  scriptOperations,
  scriptInputSchema,
  scriptUsage,
  runRoutes,
  httpMethods,
  operationPath,
  requireOperationCompatibility,
} from "../src/operations.js";
import {
  agentOperations,
  humanOnlyOperationNames,
  operationInput,
  operationInventory,
  scriptOperationNames,
  httpOperationNames,
  hostOperationNames,
  workflowRuntimeOperationNames,
} from "../src/operations.js";

describe("operation registry", () => {
  it("accounts for every registry group and keeps human-only operations out of Agent tools", () => {
    expect(operationInventory.length).toBeGreaterThan(
      workflowRuntimeOperationNames.length +
        scriptOperationNames.length +
        httpOperationNames.length +
        hostOperationNames.length,
    );
    expect(new Set(operationInventory.map((op) => op.id)).size).toBe(
      operationInventory.length,
    );
    expect(humanOnlyOperationNames).toContain("answer-gate");
    for (const operation of operationInventory) {
      expect(operation.input).toBeDefined();
      expect(operation.output).toBeDefined();
      for (const field of [
        "capability",
        "permission",
        "compatibility",
        "authority",
        "redaction",
        "findings",
        "replay",
        "confirmation",
      ] as const)
        expect(operation[field]).toBeTruthy();
      if (operation.humanOnly) expect(operation.adapters).not.toContain("mcp");
    }
    for (const operation of Object.values(agentOperations)) {
      expect(operation.id).toMatch(/^mcp\./u);
      expect(operation.schemaRevision).toBe(1);
      expect(operation.adapters).toContain("mcp");
      expect(operation.permission).toBeTruthy();
      expect(operation.inputBytes).toBeGreaterThan(0);
      expect(operation.outputBytes).toBeGreaterThan(0);
      expect([
        "none",
        "explicit",
        "preview-digest",
        "deliver-only",
        "person-instruction",
      ]).toContain(operation.confirmation);
    }
  });

  it("covers every Creator and host CLI command", () => {
    const creator = readFileSync(
      new URL("../src/cli.ts", import.meta.url),
      "utf8",
    );
    const hosts = readFileSync(
      new URL("../../hosts/src/cli.ts", import.meta.url),
      "utf8",
    );
    const commands = [...creator.matchAll(/\.command\("([^ "]+)/gu)].map(
      (match) => match[1],
    );
    expect(
      operationInventory
        .filter((operation) => operation.id.startsWith("cli."))
        .map((operation) => operation.id.slice(4))
        .sort(),
    ).toEqual(commands.sort());
    expect(new Set(hostOperationNames)).toEqual(
      new Set(
        [...hosts.matchAll(/action === "([a-z-]+)"/gu)].map(
          (match) => match[1],
        ),
      ),
    );
  });

  it("covers the live methods and the commands shipped in the frozen scripts", () => {
    expect(Object.keys(runtimeOperations).sort()).toEqual(
      Object.keys(createWorkflowRuntime()).sort(),
    );
    for (const [file, digest] of Object.entries({
      state: "2d808dd048bf734dfa02925464865adec32462c94be067863207680e95c83464",
      guard: "1c972deb5d572aa5a8eb5ad4ae6066b0d556c28f9865fcc19ad84c48433adbd5",
      handoff:
        "5c0f8e8c7fcc8acb42e7a527f859dc38c8aa601927d42b1f920f6c40ec0a4665",
      runtime:
        "1c83b9b69471be3928c2631f692315addd0f8d3b6bd24e2295c27524d13369f2",
    })) {
      const bytes = readFileSync(
        new URL("../assets/runtime/workflow-" + file + ".mjs", import.meta.url),
        "utf8",
      ).replace(/\r\n/g, "\n");
      expect(createHash("sha256").update(bytes).digest("hex")).toBe(digest);
      if (file === "state" || file === "guard") {
        const commands = new Set(
          [...bytes.matchAll(/command [!=]== "([a-z-]+)"/gu)].map(
            (match) => match[1],
          ),
        );
        expect(commands).toEqual(
          new Set(
            Object.values(scriptOperations)
              .filter((entry) => entry.file === file)
              .map((entry) => entry.command),
          ),
        );
      }
    }
    expect(scriptUsage("record")).toEqual(
      "node scripts/workflow-state.mjs record",
    );
  });
  it("shares the normalized machine schema and refuses incompatible peers", () => {
    const valid = { actionId: "one", status: "succeeded", summary: "ok" };
    expect(scriptInputSchema("record")).toEqual(scriptInputSchema("exit"));
    for (const submission of [
      valid,
      { ...valid, kind: "decision" },
      { ...valid, revision: -1 },
      { ...valid, reviewer: "self" },
      { ...valid, routing: { target: 1 } },
    ]) {
      const parsed = agentOperations.submit.input.safeParse({
        runId: "run",
        projectRoot: "/tmp",
        submission,
      });
      for (const op of [
        scriptOperations.record,
        scriptOperations.exit,
        scriptOperations.verifyAndRecord,
      ]) {
        expect(op.input.safeParse(submission).success).toBe(
          submission === valid,
        );
        expect(op.input.safeParse(submission).success).toBe(parsed.success);
      }
    }
    expect(() =>
      requireOperationCompatibility(agentOperations.submit, {
        contractVersion: 1,
        capabilities: ["reports"],
      }),
    ).toThrow("Runtime Contract");
    expect(() =>
      requireOperationCompatibility(agentOperations.submit, undefined),
    ).not.toThrow();
  });
  it("preserves HEAD, explicit confirmation and path encoding", () => {
    expect(httpMethods("/api/v1/runs/run", "runs")).toBe("GET, HEAD, POST");
    expect(httpMethods("/api/v1/runs/run/access", "runs")).toBe("GET, HEAD");
    expect(httpMethods("/api/v1/runs/run/events/g/answer", "runs")).toBeNull();
    const path = operationPath(runRoutes.answer, {
      runId: "a/b",
      gateId: "gate",
    });
    expect(path).toBe("/runs/a%2Fb/gates/gate/answer");
    expect(httpMethods("/api/v1" + path, "runs")).toBe("POST");
    expect(runRoutes.answer.input.safeParse({ choiceId: "ok" }).success).toBe(
      false,
    );
  });
  it("rejects malformed and oversized inputs before an adapter runs", () => {
    const submit = agentOperations.submit;
    expect(() =>
      operationInput(submit, {
        projectRoot: "x",
        runId: "r",
        submission: { actionId: "a", status: "succeeded", summary: "ok" },
      }),
    ).not.toThrow();
    expect(() =>
      operationInput(submit, {
        projectRoot: "x",
        runId: "r",
        submission: {
          actionId: "a",
          status: "succeeded",
          summary: "ok",
          unexpected: true,
        },
      }),
    ).toThrow();
    expect(() =>
      operationInput(submit, {
        projectRoot: "x",
        runId: "r",
        submission: {
          actionId: "a",
          status: "succeeded",
          summary: "x".repeat(50_001),
        },
      }),
    ).toThrow();
  });
});
