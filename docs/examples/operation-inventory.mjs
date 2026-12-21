import { readFileSync } from "node:fs";
import {
  agentOperations,
  operationInventory,
} from "@realityjunky/badger/operations";

const cells = (values) => "| " + values.join(" | ") + " |";
const code = (value) => "`" + value + "`";
const lines = [
  "# Phase 4 operations",
  "",
  "Generated from the built [operation registry](operation-registry.md). Routes are relative to /api/v1 except health. GET also accepts HEAD. All entries have schema revision 1. See the guide for domain checks, wire limits and replay semantics.",
  "",
  cells([
    "ID",
    "Authority",
    "Adapters or profiles",
    "Permission",
    "Confirmation",
    "Replay",
    "Findings",
  ]),
  cells(Array(7).fill("---")),
];
for (const op of operationInventory) {
  const tool = op.id.startsWith("mcp.")
    ? agentOperations[op.id.slice(4)]
    : undefined;
  lines.push(
    cells([
      code(op.id),
      op.authority,
      (tool?.profiles ?? op.adapters).join(", "),
      op.permission,
      op.confirmation,
      op.replay,
      op.findings,
    ]),
  );
}
const contents = lines.join("\n") + "\n";
if (process.argv[2] === "--check") {
  if (
    readFileSync(
      new URL("../operation-inventory.md", import.meta.url),
      "utf8",
    ).replace(/\r\n/g, "\n") !== contents
  )
    throw new Error(
      "Operation inventory changed. Rebuild the kernel and review the generated table.",
    );
} else process.stdout.write(contents);
