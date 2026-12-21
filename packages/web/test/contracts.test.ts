import { expect, it, vi, afterEach } from "vitest";
import { request, ContractError } from "../src/api/client.js";
import { stages, stageTab } from "../src/pages/workflows/stages.js";
import { catalogs } from "../src/i18n/catalog.js";
import {
  httpOperation,
  apiOperations as httpOperations,
} from "@realityjunky/badger/operations";
afterEach(() => vi.unstubAllGlobals());
it("maps stage dependencies and legacy navigation to registered operations", () => {
  expect(new Set(stages.map((stage) => stage.id)).size).toBe(stages.length);
  for (const stage of stages) {
    expect(catalogs.zh[stage.title]).toBeTruthy();
    for (const route of [stage.read, ...stage.actions])
      expect(httpOperations).toContain(route);
  }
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
