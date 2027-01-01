import { promises as fs } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const repositoryRoot = fileURLToPath(new URL("../../..", import.meta.url));
const examplesRoot = path.join(repositoryRoot, "examples");
const workflowsRoot = path.join(examplesRoot, "workflows");

const forbiddenPatterns: Array<[string, RegExp]> = [
  // Protected source trees: examples must never reference or copy from them.
  ["protected source marker", /primevo/i],
  ["protected source marker", /knowledge-bases/i],
  ["protected source marker", /raw_data/i],
  // Obvious personal data and credentials.
  ["email address", /[A-Za-z0-9._%+-]+@[A-Za-z0-9-]+(?:\.[A-Za-z0-9-]+)+/],
  [
    "home directory path",
    /(?:\/home\/|\/Users\/|[A-Za-z]:\\Users\\)[A-Za-z0-9._-]+/,
  ],
  [
    "phone number",
    /(?<!\d)(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)|\d{2,4})[\s.-]\d{3,4}[\s.-]\d{3,4}(?!\d)/,
  ],
  ["mobile number", /(?<!\d)1[3-9]\d{9}(?!\d)/],
  ["resident ID number", /(?<!\d)\d{17}[\dXx](?!\d)/],
  ["private key block", /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----/],
  [
    "access token",
    /\b(?:ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16})\b/,
  ],
];

function scanText(text: string): string[] {
  const findings: string[] = [];
  for (const [name, pattern] of forbiddenPatterns) {
    const match = pattern.exec(text);
    if (match) findings.push(`${name}: ${JSON.stringify(match[0])}`);
  }
  return findings;
}

async function listFiles(directory: string): Promise<string[]> {
  const entries = await fs.readdir(directory, { withFileTypes: true });
  const files: string[] = [];
  for (const entry of entries.sort((left, right) =>
    left.name.localeCompare(right.name),
  )) {
    const fullPath = path.join(directory, entry.name);
    if (entry.isDirectory()) files.push(...(await listFiles(fullPath)));
    else files.push(fullPath);
  }
  return files;
}

async function listExampleNames(): Promise<string[]> {
  const entries = await fs.readdir(workflowsRoot, { withFileTypes: true });
  return entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

describe("runnable examples", () => {
  it("contain no protected source markers or obvious personal data", async () => {
    const files = await listFiles(examplesRoot);
    expect(files.length).toBeGreaterThan(0);
    const findings: string[] = [];
    for (const file of files) {
      const text = await fs.readFile(file, "utf8");
      const relative = path
        .relative(repositoryRoot, file)
        .split(path.sep)
        .join("/");
      for (const finding of scanText(text)) {
        findings.push(`${relative}: ${finding}`);
      }
    }
    expect(findings).toEqual([]);
  });

  it.each([
    ["protected source marker", "See PrimEvo/data/run.csv"],
    ["protected source marker", "knowledge-bases/data corpus"],
    ["protected source marker", "raw_data/export.csv"],
    ["email address", "contact avery@example.com for details"],
    ["home directory path", "/home/avery/documents/draft.md"],
    ["phone number", "call 415-555-0123"],
    ["mobile number", "mobile 13800138000"],
    ["resident ID number", "id 110101199003074512"],
    ["private key block", "-----BEGIN PRIVATE KEY-----"],
    ["access token", "token ghp_123456789012345678901234567890"],
  ])("flags an example that contains %s %j", (_category, text) => {
    expect(scanText(text)).not.toEqual([]);
  });

  it("ship every file the runner and the fixture need", async () => {
    const names = await listExampleNames();
    expect(names).toContain("document-review");
    expect(names).toContain("data-check");
    for (const name of names) {
      const exampleDir = path.join(workflowsRoot, name);
      const files = await listFiles(exampleDir);
      const relative = files.map((file) =>
        path.relative(exampleDir, file).split(path.sep).join("/"),
      );
      expect(relative, name).toContain("README.md");
      expect(relative, name).toContain("source/SOP.md");
      expect(relative, name).toContain("plan.json");
      expect(relative, name).toContain("fixture/fixture.json");
      expect(relative, name).toContain("agent.mjs");
      expect(
        relative.filter((file) => /^skills\/[^/]+\/SKILL\.md$/u.test(file)),
        name,
      ).not.toEqual([]);
      expect(
        relative.filter((file) => /^authoring\/[^/]+\.json$/u.test(file))
          .length,
        name,
      ).toBeGreaterThan(0);
      const fixture = JSON.parse(
        await fs.readFile(
          path.join(exampleDir, "fixture", "fixture.json"),
          "utf8",
        ),
      ) as { expectations?: unknown[] };
      expect(fixture.expectations?.length ?? 0, name).toBeGreaterThan(0);
    }
  });
});
