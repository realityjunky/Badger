import { expect, it } from "vitest";
import { z } from "zod";
import { apiOperations, serviceResponses } from "../src/operations.js";
import { serviceResponse } from "../src/service-responses.js";

it("gives every registered HTTP operation an output schema and the same response registry key set", () => {
  const registered = apiOperations.map(
    (operation) => operation.method + " " + operation.path,
  );
  expect(new Set(registered).size).toBe(registered.length);
  expect(Object.keys(serviceResponses).sort()).toEqual(registered.sort());

  for (const operation of apiOperations) {
    const key = operation.method + " " + operation.path;
    const schema = serviceResponse(operation.method, operation.path);
    expect(schema, key).toBeInstanceOf(z.ZodType);
    expect(schema, key).toBe(operation.output);
    expect(schema.safeParse({}).success, key + " accepts {}").toBe(false);
    expect(schema.safeParse(null).success, key + " accepts null").toBe(false);
    expect(
      (serviceResponses as Record<string, z.ZodType>)[key],
      key + " registry entry",
    ).toBe(schema);
  }
});

it("refuses to resolve a response contract for an unregistered route", () => {
  expect(() => serviceResponse("GET", "/not-a-route")).toThrow(
    "Missing response contract for GET /not-a-route",
  );
  expect(() => serviceResponse("POST", "/me/runs")).toThrow(
    "Missing response contract for POST /me/runs",
  );
});
