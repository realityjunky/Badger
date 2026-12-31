import { expect, it, vi, afterEach } from "vitest";
import { request, ContractError } from "../src/api/client.js";
import { stages, stageFor, stageTab } from "../src/pages/workflows/stages.js";
import { dashboardResponseKeys, endpoints } from "../src/api/responses.js";
import { call } from "../src/api/client.js";
import { catalogs } from "../src/i18n/catalog.js";
import {
  httpOperation,
  apiOperations as httpOperations,
  serviceResponses,
} from "@realityjunky/badger/operations";
afterEach(() => vi.unstubAllGlobals());
it("maps stage dependencies and legacy navigation to registered operations", () => {
  expect(new Set(stages.map((stage) => stage.id)).size).toBe(stages.length);
  for (const stage of stages) {
    expect(catalogs.zh[stage.title]).toBeTruthy();
    for (const route of [stage.read, ...stage.actions])
      expect(httpOperations).toContain(route);
  }
  expect(() => stageFor("unregistered")).toThrow("Missing stage contract");
  for (const stage of stages) expect(stageFor(stage.id)).toBe(stage);
  expect(stageTab("proposal", true)).toBe("release");
  expect(stageTab("proposal", false)).toBe("plan");
  for (const operation of httpOperations)
    expect(
      httpOperation(operation.method, "/api/v1" + operation.path)?.id,
    ).toBe(operation.id);
});
it("retries safe reads once and rejects malformed records", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(new Response("", { status: 503 }))
    .mockResolvedValueOnce(Response.json({ runs: [{}] }));
  vi.stubGlobal("fetch", fetch);
  await expect(request("", "/me/runs")).rejects.toBeInstanceOf(ContractError);
  expect(fetch).toHaveBeenCalledTimes(2);
});
it("preserves conflict identity and never retries writes", async () => {
  const fetch = vi.fn().mockResolvedValue(
    Response.json(
      {
        error: { message: "stale" },
        record: { revision: 9 },
        findings: [{ code: "stale", message: "refresh" }],
      },
      { status: 409, headers: { "x-request-id": "original" } },
    ),
  );
  vi.stubGlobal("fetch", fetch);
  await expect(
    request("", "/runs/run/gates/gate/preview", "POST", { choiceId: "yes" }),
  ).rejects.toMatchObject({
    status: 409,
    currentRevision: 9,
    requestId: "original",
    findings: [{ code: "stale" }],
  });
  expect(fetch).toHaveBeenCalledTimes(1);
});
it("rejects malformed publication and package records at the shared boundary", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(
      Response.json({ publications: [{ id: "publication" }] }),
    );
  vi.stubGlobal("fetch", fetch);
  await expect(
    request("", "/workflows/workflow/publications"),
  ).rejects.toBeInstanceOf(ContractError);

  vi.mocked(fetch).mockResolvedValue(
    Response.json({
      publication: { id: "publication", packageHash: "a".repeat(64) },
      snapshot: { packageHash: "a".repeat(64), files: [] },
    }),
  );
  await expect(
    request("", "/workflows/workflow/publications/publication/package"),
  ).rejects.toBeInstanceOf(ContractError);
});
it("rejects absent records across the registered API", () => {
  for (const operation of httpOperations) {
    expect(operation.output.safeParse({}).success, operation.id).toBe(false);
    expect(operation.output.safeParse(null).success, operation.id).toBe(false);
  }
});
it("uses the registered path and rejects incomplete authoring views", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValue(Response.json({ editable: true, revision: 1 }));
  vi.stubGlobal("fetch", fetch);
  await expect(
    call("", endpoints.workflows.dossier, {
      workflowId: "two words",
      versionId: "v1",
    }),
  ).rejects.toMatchObject({ status: 502 });
  expect(fetch.mock.calls[0][0]).toContain(
    "/workflows/two%20words/versions/v1/working-dossier",
  );
});
it("blocks malformed job records and stale publication identities", async () => {
  const fetch = vi
    .fn()
    .mockResolvedValueOnce(Response.json({ jobs: [{ id: "job" }] }));
  vi.stubGlobal("fetch", fetch);
  await expect(
    call("", endpoints.workflows.jobs, {
      workflowId: "workflow",
      versionId: "v1",
    }),
  ).rejects.toMatchObject({ status: 502 });
  const hash = "a".repeat(64);
  const publication = {
    id: "different",
    workflowVersionId: "version",
    versionNumber: 1,
    versionName: "v1",
    reviewId: "review",
    packageId: "package",
    packageHash: hash,
    publisherId: "person",
    publisherName: "Reviewer",
    publishedAt: "2026-01-01",
    fileCount: 1,
  };
  const snapshot = {
    packageHash: hash,
    inventory: [{ path: "file", bytes: 1, owner: "auto", sha256: hash }],
    files: [{ path: "file", content: "x" }],
  };
  const route = httpOperation(
    "GET",
    "/api/v1/workflows/workflow/publications/expected/package",
  )!;
  expect(route.output.safeParse({ publication, snapshot }).success).toBe(true);
  fetch.mockResolvedValueOnce(Response.json({ publication, snapshot }));
  await expect(
    call("", endpoints.workflows.published, {
      workflowId: "workflow",
      publicationId: "expected",
    }),
  ).rejects.toMatchObject({ status: 502 });
});

it("derives every dashboard response from a registered service response contract", () => {
  expect([...dashboardResponseKeys].sort()).toEqual(
    httpOperations
      .map((operation) => operation.method + " " + operation.path)
      .sort(),
  );
  for (const key of dashboardResponseKeys) {
    expect(Object.hasOwn(serviceResponses, key), key).toBe(true);
    expect(
      serviceResponses[key as keyof typeof serviceResponses].safeParse({})
        .success,
      key,
    ).toBe(false);
  }
  for (const [group, routes] of Object.entries(endpoints)) {
    for (const [name, key] of Object.entries(routes)) {
      const [method, path] = key.split(" ") as [string, string];
      const operation = httpOperation(method, "/api/v1" + path);
      expect(operation, group + "." + name).toBeTruthy();
      expect(Object.hasOwn(serviceResponses, key), key).toBe(true);
      expect(operation!.output, key).toBe(
        serviceResponses[key as keyof typeof serviceResponses],
      );
      expect(operation!.output.safeParse({}).success, key).toBe(false);
    }
  }
});
