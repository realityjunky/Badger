import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { expect, it } from "vitest";
import { parseBadgerResponse } from "../src/api.js";
import { createBadgerMcp } from "../src/index.js";

const run = (overrides: Record<string, unknown> = {}) => ({
  id: "run-1",
  workflowId: "workflow-1",
  publicationId: "publication-1",
  packageHash: "a".repeat(64),
  personId: "person-1",
  personName: "Person",
  localRunId: "local-1",
  hostLabel: "Host",
  agentHost: "Agent Host",
  testRun: false,
  createdAt: "2026-01-01T00:00:00.000Z",
  updatedAt: "2026-01-01T00:00:00.000Z",
  lastSequence: 1,
  projection: null,
  continuation: null,
  needsRecovery: false,
  integrityFindings: [],
  recovery: null,
  ...overrides,
});

async function callTool(
  profile: string,
  routes: Record<string, () => Response | Promise<Response>>,
  name: string,
  args: Record<string, unknown>,
) {
  const seen: string[] = [];
  const server = createBadgerMcp({
    url: "https://badger.example",
    token: "test-token",
    agentHost: "Test Agent",
    profile,
    fetch: async (url, init) => {
      const parsed = new URL(url);
      const key = `${init.method} ${parsed.pathname.replace(/^\/api\/v1/u, "")}`;
      seen.push(key);
      const route = routes[key];
      if (!route) throw new Error(`Unexpected fixture request: ${key}`);
      return route();
    },
  });
  const client = new Client({ name: "response-contract", version: "1" });
  const [agent, host] = InMemoryTransport.createLinkedPair();
  try {
    await server.connect(host);
    await client.connect(agent);
    const reply = await client.callTool({ name, arguments: args });
    return { reply, seen };
  } finally {
    await client.close();
    await server.close();
  }
}

function errorText(reply: Awaited<ReturnType<Client["callTool"]>>) {
  expect(reply.isError).toBe(true);
  const content = reply.content as { type: string; text: string }[];
  expect(content).toHaveLength(1);
  expect(content[0]!.type).toBe("text");
  expect(reply).not.toHaveProperty("structuredContent");
  return content[0]!.text;
}

it("refuses a malformed Run list before my_runs returns any partial Run", async () => {
  const { reply, seen } = await callTool(
    "operator",
    {
      "GET /me/mcp": () =>
        Response.json({ capabilities: { operateRuns: true }, profiles: [] }),
      "GET /me/runs": () =>
        Response.json({ runs: [run({ lastSequence: -1 })] }),
    },
    "my_runs",
    {},
  );
  const text = errorText(reply);
  expect(text).toContain(
    "Badger returned a malformed response for http.GET /me/runs",
  );
  expect(text).toContain("runs.0.lastSequence");
  expect(seen).toEqual(["GET /me/mcp", "GET /me/runs"]);
});

it("refuses a malformed working dossier job in the engineer tool module", async () => {
  const { reply, seen } = await callTool(
    "engineer",
    {
      "GET /me/mcp": () =>
        Response.json({ capabilities: { compose: true }, profiles: [] }),
      "GET /workflows/workflow-1/versions/version-1/working-dossier/job": () =>
        Response.json({
          chatAnswers: [],
          dossier: {},
          fields: {},
          findingResponses: [],
          instructions: "Read the dossier.",
          pins: [],
          reviewUrl: "/review",
          reviewedAnswers: [],
          questionRevision: 0,
          template: {},
          versionId: "",
          workflow: {},
          workflowId: "workflow-1",
        }),
    },
    "working_dossier_job",
    { workflowId: "workflow-1", versionId: "version-1" },
  );
  const text = errorText(reply);
  expect(text).toContain(
    "Badger returned a malformed response for http.GET /workflows/:workflowId/versions/:versionId/working-dossier/job",
  );
  expect(text).toContain("versionId");
  expect(seen).toEqual([
    "GET /me/mcp",
    "GET /workflows/workflow-1/versions/version-1/working-dossier/job",
  ]);
});

it("refuses a malformed write response before the expert tool returns it", async () => {
  const { reply, seen } = await callTool(
    "expert",
    {
      "GET /me/mcp": () =>
        Response.json({
          capabilities: { raiseConcern: true },
          profiles: [],
        }),
      "POST /workflows/workflow-1/versions/version-1/questionnaire/concerns":
        () => Response.json({ concern: "not-an-object" }),
    },
    "raise_concern",
    {
      workflowId: "workflow-1",
      versionId: "version-1",
      text: "A concern the user volunteered.",
    },
  );
  const text = errorText(reply);
  expect(text).toContain(
    "Badger returned a malformed response for http.POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns",
  );
  expect(text).toContain("concern");
  expect(seen).toEqual([
    "GET /me/mcp",
    "POST /workflows/workflow-1/versions/version-1/questionnaire/concerns",
  ]);
});

it("names an unreadable response and the operation without returning a value", async () => {
  const { reply } = await callTool(
    "operator",
    {
      "GET /me/mcp": () =>
        Response.json({ capabilities: { operateRuns: true }, profiles: [] }),
      "GET /me/runs": () =>
        new Response("{not json", {
          status: 200,
          headers: { "content-type": "application/json" },
        }),
    },
    "my_runs",
    {},
  );
  expect(errorText(reply)).toBe(
    "Badger returned an unreadable response for http.GET /me/runs",
  );
});

it("keeps the non-2xx error mapping unchanged", async () => {
  const { reply } = await callTool(
    "operator",
    {
      "GET /me/mcp": () =>
        Response.json({ capabilities: { operateRuns: true }, profiles: [] }),
      "GET /me/runs": () =>
        Response.json(
          { error: { code: "denied", message: "Access denied" } },
          { status: 403 },
        ),
    },
    "my_runs",
    {},
  );
  const text = errorText(reply);
  expect(text).toContain("Badger 403 denied: Access denied");
  expect(text).not.toContain("malformed response");
});

it("parses through one helper that returns the original body or names the operation and field path", () => {
  const body = { runs: [run()] };
  expect(parseBadgerResponse("GET", "/me/runs", body)).toBe(body);
  expect(() =>
    parseBadgerResponse("GET", "/me/runs", { runs: [run({ id: "" })] }),
  ).toThrow("http.GET /me/runs: runs.0.id");
  expect(() => parseBadgerResponse("GET", "/not-a-route", {})).toThrow(
    "unregistered operation GET /not-a-route",
  );
});
