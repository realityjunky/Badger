import { readFileSync } from "node:fs";

const [
  notesPath = "outputs/notes/review.md",
  reportPath = "outputs/review.md",
] = process.argv.slice(2);
const notes = readFileSync(notesPath, "utf8");
const report = readFileSync(reportPath, "utf8");
const checks = {
  notesOwner: /^Owner:\s*\S+/mu.test(notes),
  notesDate: /^Date:\s*\S+/mu.test(notes),
  notesDecision: /^Decision:\s*\S+/mu.test(notes),
  reportVerdict: /^Verdict:\s*(?:PASS|FAIL)\s*$/mu.test(report),
};
const passed = Object.values(checks).every(Boolean);
process.stdout.write(JSON.stringify({ passed, checks }) + "\n");
process.exitCode = passed ? 0 : 1;
