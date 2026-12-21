import { expect, it } from "vitest";
import { operationInventory } from "@realityjunky/badger/operations";
import { startTestService } from "@realityjunky/badger-server/testing";

it("checks the Allow headers for registered HTTP operations", async () => {
  const service = await startTestService();
  try {
    const paths = new Map<string, Set<string>>();
    for (const { id } of operationInventory) {
      if (!id.startsWith("http.")) continue;
      const [verb, template] = id.slice(5).split(" ");
      const path =
        "/api/v1" +
        template.replace(/:([A-Za-z]+)/gu, (_, key: string) =>
          key === "index" ? "1" : key === "hash" ? "a".repeat(64) : "fixture",
        );
      if (!paths.has(path)) paths.set(path, new Set());
      const allowed = paths.get(path)!;
      allowed.add(verb);
      if (verb === "GET") allowed.add("HEAD");
    }
    const differences = [];
    for (const [path, allowed] of paths) {
      const response = await service.request(path, { method: "OPTIONS" });
      const methods = response.headers
        .get("allow")
        ?.split(", ")
        .sort()
        .join(",");
      if (response.status !== 405 || methods !== [...allowed].sort().join(","))
        differences.push({
          path,
          methods,
          expected: [...allowed],
          status: response.status,
        });
      await response.text();
    }
    expect(differences).toEqual([]);
  } finally {
    await service.close();
  }
}, 60000);
