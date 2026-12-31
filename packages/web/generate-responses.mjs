import { readFileSync, writeFileSync } from "node:fs";
import { format } from "prettier";
import {
  apiOperations,
  runRoutes,
  workflowRoutes,
  serviceResponses,
} from "@realityjunky/badger/operations";

const source = new URL("./src/api/responses.ts", import.meta.url);
const lines = [];
const keys = new Set();
const remaining = new Set(Object.keys(serviceResponses));
const routeKey = (route) => route.method + " " + route.path;
const keysFor = (routes) =>
  Object.fromEntries(
    Object.entries(routes).map(([name, route]) => [name, routeKey(route)]),
  );
const releaseKeys = Object.fromEntries(
  apiOperations
    .filter((operation) =>
      /\/review\/(?:approve|publish)(?:-preview)?$/u.test(operation.path),
    )
    .map((operation) => [operation.path.split("/").at(-1), routeKey(operation)]),
);
for (const operation of apiOperations) {
  const key = routeKey(operation);
  if (keys.has(key)) throw Error("Duplicate operation " + key);
  keys.add(key);
  if (!operation.output?.safeParse || operation.output.safeParse({}).success)
    throw Error("Missing response schema for " + key);
  if (!Object.hasOwn(serviceResponses, key))
    throw Error("Missing response contract for " + key);
  remaining.delete(key);
  lines.push(JSON.stringify(key) + ":RecordFor<" + JSON.stringify(key) + ">;");
}
if (remaining.size)
  throw Error("Unregistered service responses " + [...remaining].join(", "));
const contents = await format(
  [
    'import type {serviceResponses} from "@realityjunky/badger/operations";',
    'type RecordFor<Key extends keyof typeof serviceResponses>=(typeof serviceResponses)[Key]["_output"];',
    "export interface DashboardResponses {",
    ...lines.sort(),
    "}",
    "export const dashboardResponseKeys=" +
      JSON.stringify([...keys].sort()) +
      " as const;",
    "export const endpoints=" +
      JSON.stringify({
        runs: keysFor(runRoutes),
        workflows: keysFor(workflowRoutes),
        release: releaseKeys,
      }) +
      " as const;",
  ].join("\n"),
  { parser: "typescript" },
);
if (process.argv.includes("--check")) {
  if (readFileSync(source, "utf8") !== contents)
    throw Error("Regenerate dashboard responses after changing the registry");
} else writeFileSync(source, contents);
console.log(lines.length + " operations");
