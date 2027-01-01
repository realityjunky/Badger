import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";

const [inputPath = "inputs/records.csv", outputPath = "outputs/summary.json"] =
  process.argv.slice(2);
const lines = readFileSync(inputPath, "utf8")
  .split(/\r?\n/u)
  .map((line) => line.trim())
  .filter((line) => line.length > 0);
const [headerLine, ...dataLines] = lines;
if (!headerLine) throw new Error("The input table has no header row.");
const headers = headerLine.split(",").map((value) => value.trim());
const requiredColumns = ["id", "label", "amount"];
const missingColumns = requiredColumns.filter(
  (column) => !headers.includes(column),
);
const rows = [];
const invalidRows = [];
for (const line of dataLines) {
  const cells = line.split(",").map((value) => value.trim());
  const row = Object.fromEntries(
    headers.map((header, index) => [header, cells[index] ?? ""]),
  );
  rows.push(row);
  const problems = [];
  if (!row.id) problems.push("missing id");
  if (!row.label) problems.push("missing label");
  if (!/^-?\d+(?:\.\d+)?$/u.test(row.amount ?? "")) {
    problems.push("amount is not a number");
  }
  if (problems.length > 0) invalidRows.push({ id: row.id ?? "", problems });
}
const seenIds = new Set();
const duplicateIds = [];
for (const row of rows) {
  if (!row.id) continue;
  if (seenIds.has(row.id)) duplicateIds.push(row.id);
  seenIds.add(row.id);
}
const status =
  missingColumns.length === 0 &&
  invalidRows.length === 0 &&
  duplicateIds.length === 0
    ? "pass"
    : "fail";
const summary = {
  schema: "data-check.summary.v1",
  rows: rows.length,
  valid: rows.length - invalidRows.length,
  invalid: invalidRows.length,
  duplicateIds: [...new Set(duplicateIds)],
  missingColumns,
  status,
};
mkdirSync(path.dirname(outputPath), { recursive: true });
writeFileSync(outputPath, JSON.stringify(summary, null, 2) + "\n");
process.stdout.write(JSON.stringify(summary) + "\n");
process.exitCode = status === "pass" ? 0 : 1;
