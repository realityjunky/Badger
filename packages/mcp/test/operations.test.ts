import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { agentOperations } from "@realityjunky/badger/operations";
import { z } from "zod";
import { expect, it } from "vitest";
import { createBadgerMcp } from "../src/index.js";

it("refuses an incompatible mirror before installing or creating a Run", async () => {
  const projectRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), "badger-contract-"),
  );
  const seen: string[] = [];
  const server = createBadgerMcp({
    url: "https://badger.example",
    token: "test",
    agentHost: "test",
    profile: "operator",
    fetch: async (url) => {
      seen.push(url);
      return {
        ok: true,
        status: 200,
        headers: { get: () => null },
        json: async () =>
          url.endsWith("/me/mcp")
            ? { capabilities: { operateRuns: true }, profiles: [] }
            : {
                personId: "person",
                agentHost: "test",
                runtimeContract: { contractVersion: 2, capabilities: [] },
              },
      };
    },
  });
  const client = new Client({ name: "incompatible", version: "1" });
  const [agent, host] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(host);
    await client.connect(agent);
    const reply = await client.callTool({
      name: "start",
      arguments: {
        workflowId: "workflow",
        publicationId: "release",
        packageHash: "a".repeat(64),
        hostLabel: "local",
        projectRoot,
        runId: "run",
        confirmed: true,
      },
    });
    expect(reply.isError).toBe(true);
    expect(JSON.stringify(reply.content)).toContain("Runtime Contract");
    expect(seen.map((url) => new URL(url).pathname)).toEqual([
      "/api/v1/me/mcp",
      "/api/v1/workflows/workflow/runs/access",
    ]);
    expect(await fs.readdir(projectRoot)).toEqual([]);
  } finally {
    await client.close();
    await server.close();
    await fs.rm(projectRoot, { recursive: true, force: true });
  }
});

it.each(["operator", "engineer", "expert", "auto"] as const)(
  "binds exactly the registered %s definitions and checks capabilities before dispatch",
  async (profile) => {
    const allowed = Object.fromEntries(
      Object.values(agentOperations).map((op) => [op.permission, true]),
    );
    const calls: string[] = [];
    const server = createBadgerMcp({
      url: "https://badger.example",
      token: "test",
      agentHost: "test",
      profile,
      fetch: async (url) => {
        calls.push(url);
        return {
          ok: true,
          status: 200,
          headers: { get: () => null },
          json: async () => ({ capabilities: allowed, profiles: [] }),
        };
      },
    });
    const client = new Client({ name: "contracts", version: "1" });
    const [agent, host] = InMemoryTransport.createLinkedPair();
    try {
      await server.connect(host);
      await client.connect(agent);
      const listed = (await client.listTools()).tools;
      const expected = Object.values(agentOperations).filter(
        (op) => profile === "auto" || op.profiles.includes(profile),
      );
      expect(listed.map((tool) => tool.name).sort()).toEqual(
        expected.map((op) => op.name).sort(),
      );
      for (const op of expected) {
        const tool = listed.find((entry) => entry.name === op.name)!;
        expect(tool.inputSchema).toEqual(z.toJSONSchema(op.input));
        expect(tool.annotations?.readOnlyHint).toEqual(op.readOnly);
      }
      for (const name of [
        "approve",
        "publish",
        "answer_gate",
        "accept",
        "confirm",
        "acknowledge",
        "dispute",
      ]) {
        expect(listed.some((tool) => tool.name === name)).toBe(false);
      }
      allowed.operateRuns = false;
      expect(
        (await client.listTools()).tools.some((tool) => tool.name === "submit"),
      ).toBe(false);
      expect(
        (await client.callTool({ name: "submit", arguments: {} })).isError,
      ).toBe(true);
      expect(calls.every((url) => url.endsWith("/me/mcp"))).toBe(true);
    } finally {
      await client.close();
      await server.close();
    }
  },
);
