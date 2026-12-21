import { it, expect, afterEach } from "vitest";
import {
  configureTelemetry,
  withRequest,
  correlation,
  openTelemetry,
  telemetry,
  measured,
  type Observation,
} from "../src/telemetry.js";
afterEach(() => configureTelemetry());
it("projects only bounded measurements and hashed references", async () => {
  const sent: Observation[] = [];
  const port = telemetry({
    send(event) {
      sent.push(event);
    },
  });
  const input = {
    area: "report",
    outcome: "failed",
    operation: "token-secret",
    run: "/home/private/answer.txt",
    answer: "private",
    depth: Infinity,
    ageMs: -1,
    job: "a".repeat(700),
    lag: 5,
  } as const;
  withRequest("cookie-secret", () => port.record(input));
  await expect.poll(() => sent.length).toBe(1);
  expect(sent[0]).toEqual({
    area: "report",
    outcome: "failed",
    lag: 5,
    at: expect.any(Number),
    schema: 1,
    ids: {
      request: correlation("cookie-secret"),
      operation: correlation(input.operation),
      run: correlation(input.run),
    },
  });
  expect(JSON.stringify(sent)).not.toMatch(/private|secret|answer/);
});
it("bounds stalled sends and isolates failing exports from domain work", async () => {
  const port = telemetry({ send: () => new Promise<void>(() => {}) });
  for (let index = 0; index < 1000; index++)
    port.record({ area: "worker", outcome: "attempt" });
  expect(port.stats()).toMatchObject({ dropped: 872, queued: 128 });
  let attempts = 0;
  configureTelemetry({
    send() {
      attempts++;
      throw Error("offline");
    },
  });
  const state: string[] = [];
  expect(
    await measured({ area: "authoring" }, async () => state.push("saved")),
  ).toBe(1);
  await expect.poll(() => attempts).toBe(2);
  expect(state).toEqual(["saved"]);
  await expect(
    measured({ area: "runtime" }, async () => {
      throw Error("original");
    }),
  ).rejects.toThrow("original");
});
it("keeps metric labels finite across distinct IDs and separates retries", async () => {
  const labels: unknown[] = [];
  const record = (_value: number, attributes: unknown) => {
    labels.push(attributes);
  };
  const port = telemetry(
    openTelemetry({
      createCounter: () => ({ add: record }),
      createHistogram: () => ({ record }),
    }),
  );
  for (const outcome of ["attempt", "retry", "accepted"] as const)
    port.record({ area: "worker", job: outcome, attempt: 1, outcome });
  await expect.poll(() => port.stats().sent).toBe(3);
  expect(labels).toEqual(
    ["attempt", "retry", "accepted"].flatMap((outcome) =>
      Array(2).fill({ area: "worker", outcome }),
    ),
  );
  const off = telemetry();
  off.record({ area: "runtime", outcome: "failed" });
  expect(off.stats().queued).toBe(0);
});
