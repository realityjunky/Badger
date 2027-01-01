// Deterministic stand-in Agent used only by examples/run-examples.mjs.
// It reads the trial prompt, drives the installed package's script adapter,
// and produces the example's artifacts from the fixture inputs.
import { execFileSync } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  writeFileSync,
} from "node:fs";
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

const draft = readFileSync("inputs/draft.md", "utf8");
const fields = {};
for (const key of ["Owner", "Date", "Decision"]) {
  const match = new RegExp(`^${key}:\\s*(.+)$`, "mu").exec(draft);
  if (!match) throw new Error(`The draft is missing the ${key} line.`);
  fields[key] = match[1].trim();
}

workflowState("init", "--run-id", "document-review-example");
let next = workflowState("next");
if (next.currentNode !== "extract") {
  throw new Error(
    `Expected the extract Node first, received ${next.currentNode}.`,
  );
}

mkdirSync("outputs/notes", { recursive: true });
writeFileSync(
  "outputs/notes/review.md",
  [
    "# Review Notes",
    "",
    `Owner: ${fields.Owner}`,
    `Date: ${fields.Date}`,
    `Decision: ${fields.Decision}`,
    "",
    "Checklist: the draft names one owner, one dated reference, and one decision.",
    "Observation: one caption still uses the old series name and needs correction.",
    "",
  ].join("\n"),
);
workflowState(
  "record",
  "extract",
  JSON.stringify({
    summary:
      "Extracted the draft owner, date, and decision into the review notes.",
    artifacts: { "extract.v1.notes": "outputs/notes/review.md" },
    schemaEvidence: {
      "extract.v1.summary":
        "The review notes carry Owner, Date, and Decision lines from the draft.",
    },
  }),
);

next = workflowState("next");
const pending = next.pendingAction;
if (
  !pending ||
  pending.type !== "ask_user" ||
  pending.decisionId !== "review-gate"
) {
  throw new Error("Expected the review-gate pending decision.");
}
if (!pending.scope?.artifacts?.length) {
  throw new Error("The review-gate decision did not capture the notes scope.");
}
workflowState(
  "decide",
  "review",
  JSON.stringify({
    choiceId: "accept",
    reviewer: { subject: "reviewer", authorities: ["document-review:decide"] },
    rationale:
      "The draft names one owner, one dated reference, and one decision, with a tracked caption fix.",
    scope: pending.scope,
  }),
);

next = workflowState("next");
if (next.currentNode !== "finalize") {
  throw new Error(
    `Expected the finalize Node next, received ${next.currentNode}.`,
  );
}

writeFileSync(
  "outputs/review.md",
  [
    "# Review Report",
    "",
    `Owner: ${fields.Owner}`,
    `Date: ${fields.Date}`,
    "",
    "The draft names one owner, one dated reference, and one decision.",
    "The caption fix is tracked before publication.",
    "",
    "Verdict: PASS",
    "",
  ].join("\n"),
);
const checker = findBundledScript(packageRoot, "check-review.mjs");
const checkerOutput = execFileSync(
  process.execPath,
  [checker, "outputs/notes/review.md", "outputs/review.md"],
  { cwd: process.cwd(), encoding: "utf8" },
);
const checkerResult = JSON.parse(checkerOutput);
if (!checkerResult.passed) {
  throw new Error(`The bundled checker failed: ${checkerOutput}`);
}
const notesVersionId = pending.scope.artifacts[0].versionId;
workflowState(
  "record",
  "finalize",
  JSON.stringify({
    summary:
      "Wrote the review report from the accepted notes and passed the bundled checker.",
    artifacts: { "report.v1.report": "outputs/review.md" },
    artifactVersions: { "extract.v1.notes": notesVersionId },
    schemaEvidence: { "report.v1.verdict": "PASS" },
    guardrails: {
      checklist: {
        passed: true,
        checker: "scripts/check-review.mjs",
        checks: checkerResult.checks,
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
process.stdout.write("document-review trial agent complete\n");
