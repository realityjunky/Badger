// Deterministic stand-in Agent used only by examples/run-examples.mjs.
// It reads the trial prompt, drives the installed package's script adapter,
// and produces the example's structured artifact by running the bundled script.
import { execFileSync } from "node:child_process";
import { existsSync, readFileSync, readdirSync } from "node:fs";
import path from "node:path";

function entrySkillPath(promptPath) {
  const prompt = readFileSync(promptPath, "utf8");
  const match = /^Installed entry Skill: (.+)$/mu.exec(prompt);
  if (!match)
    throw new Error("Trial prompt does not name the installed entry Skill.");
  return match[1].trim();
}

function findBundledScript(packageRoot, scriptName) {
  const queue = [packageRoot];
  while (queue.length > 0) {
    const directory = queue.shift();
    for (const entry of readdirSync(directory, { withFileTypes: true })) {
      const candidate = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "scripts" && directory !== packageRoot) {
          const bundled = path.join(candidate, scriptName);
          if (existsSync(bundled)) return bundled;
          continue;
        }
        if (entry.name !== ".badger") queue.push(candidate);
      }
    }
  }
  throw new Error(
    `Bundled script ${scriptName} is missing from the installed package.`,
  );
}

const promptPath = process.argv[2];
if (!promptPath) {
  throw new Error("Expected the trial prompt path as the first argument.");
}
const packageRoot = path.dirname(entrySkillPath(promptPath));
const stateScript = path.join(packageRoot, "scripts", "workflow-state.mjs");

function workflowState(...args) {
  const stdout = execFileSync(
    process.execPath,
    [stateScript, ...args, "--json"],
    {
      cwd: process.cwd(),
      encoding: "utf8",
    },
  );
  return JSON.parse(stdout);
}

workflowState("init", "--run-id", "data-check-example");
const next = workflowState("next");
if (next.currentNode !== "inspect") {
  throw new Error(`Expected the inspect Node, received ${next.currentNode}.`);
}

const summarize = findBundledScript(packageRoot, "summarize.mjs");
const stdout = execFileSync(
  process.execPath,
  [summarize, "inputs/records.csv", "outputs/summary.json"],
  { cwd: process.cwd(), encoding: "utf8" },
);
const summary = JSON.parse(stdout);
if (summary.status !== "pass") {
  throw new Error(`The bundled script reported status ${summary.status}.`);
}
workflowState(
  "record",
  "inspect",
  JSON.stringify({
    summary:
      "Ran the bundled script over the input table and recorded the structured summary counts.",
    artifacts: { "summary.v1.summary": "outputs/summary.json" },
    schemaEvidence: {
      "summary.v1.counts": {
        rows: summary.rows,
        valid: summary.valid,
        invalid: summary.invalid,
        duplicateIds: summary.duplicateIds,
        missingColumns: summary.missingColumns,
        status: summary.status,
      },
    },
  }),
);

const finalStatus = workflowState("status");
if (finalStatus.status !== "completed") {
  throw new Error(
    `Expected a completed Run, received ${finalStatus.status ?? finalStatus.disposition}.`,
  );
}
process.stdout.write("data-check trial agent complete\n");
