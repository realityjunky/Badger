import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  checkSkillSources,
  readSkillSourceManifest,
} from "../src/skill/find.js";

const skill = path.resolve("assets/skills/badger-workflow-questionnaire");
const helper = path.join(skill, "scripts/review-sources.mjs");

describe("questionnaire source preparation", () => {
  let project: string;
  beforeEach(async () => {
    project = await fs.mkdtemp(path.join(os.tmpdir(), "badger-prepare-"));
  });
  afterEach(async () => fs.rm(project, { recursive: true, force: true }));

  async function writeSkill(name: string, files: Record<string, string>) {
    const root = path.join(project, "skills", name);
    await fs.mkdir(path.join(root, "scripts"), { recursive: true });
    await fs.writeFile(
      path.join(root, "SKILL.md"),
      `---\nname: ${name}\ndescription: Exhibit records\n---\nPrivate draft body.\n`,
    );
    for (const [file, content] of Object.entries(files))
      await fs.writeFile(path.join(root, file), content);
  }

  function review(input: string, ...args: string[]) {
    return spawnSync(process.execPath, [helper, ...args], {
      cwd: project,
      encoding: "utf8",
      input,
    });
  }

  it("checks the documented manifest using the kernel and exposes gaps in available sources", async () => {
    const guide = await fs.readFile(
      path.join(skill, "reference/source-preparation.md"),
      "utf8",
    );
    const example = guide.split(/```json\r?\n/u)[1].split(/\r?\n```/u)[0];
    const manifest = path.join(project, "sources.json");
    await fs.writeFile(manifest, example);
    const { sources } = await readSkillSourceManifest(manifest);
    await writeSkill("catalog-draft", {
      "scripts/write.mjs": "throw Error('never run')",
    });
    await writeSkill("catalog-review", {});
    const check = async () => {
      const candidates = await checkSkillSources({
        projectRoot: project,
        sources,
      });
      const result = review(JSON.stringify({ candidates }), "sources.json");
      expect(result.status, result.stderr).toBe(0);
      expect(result.stdout).not.toContain(project);
      expect(result.stdout).not.toContain("Private draft body");
      return JSON.parse(result.stdout);
    };
    const initial = await check();
    expect(initial.observations).toEqual([]);
    expect(initial.sources).toMatchObject([
      { name: "catalog-draft", scripts: 1 },
      { name: "catalog-review", scripts: 0 },
    ]);

    await fs.writeFile(
      manifest,
      example.replace('"local-writes"', '"network"'),
    );
    expect((await check()).observations).toEqual([
      {
        kind: "manifest-effects-changed",
        name: "catalog-draft",
        path: "scripts/write.mjs",
      },
    ]);
    await fs.writeFile(manifest, example);

    const root = path.join(project, "skills/catalog-draft");
    await fs.rename(
      path.join(root, "scripts/write.mjs"),
      path.join(root, "scripts/save.mjs"),
    );
    await fs.writeFile(path.join(root, "extra.py"), "pass");
    const changed = await check();
    expect(changed.sources[0].hash).not.toEqual(initial.sources[0].hash);
    expect(changed.sources[1].hash).toEqual(initial.sources[1].hash);
    expect(changed.observations).toEqual(
      expect.arrayContaining([
        {
          kind: "unmatched-declaration",
          name: "catalog-draft",
          path: "scripts/write.mjs",
        },
        {
          kind: "undeclared-effects",
          name: "catalog-draft",
          path: "scripts/save.mjs",
        },
        {
          kind: "possible-helper-outside-scripts",
          name: "catalog-draft",
          path: "extra.py",
        },
      ]),
    );
  });

  it("separates path reuse from differing disclosures for identical bytes", async () => {
    for (const name of ["issue", "record"]) {
      await writeSkill(name, {
        "scripts/entry.mjs": `// ${name}`,
        "scripts/shared.mjs": "// shared",
      });
    }
    const candidates = await checkSkillSources({
      projectRoot: project,
      sources: [
        {
          name: "issue",
          location: "skills/issue",
          scripts: {
            "scripts/entry.mjs": "none",
            "scripts/shared.mjs": "local-writes",
          },
        },
        {
          name: "record",
          location: "skills/record",
          scripts: {
            "scripts/entry.mjs": "none",
            "scripts/shared.mjs": ["local-writes", "network"],
          },
        },
      ],
    });
    const result = review(JSON.stringify({ candidates }));
    expect(result.status).toBe(0);
    expect(JSON.parse(result.stdout).observations).toMatchObject([
      {
        kind: "different-script-bytes",
        path: "scripts/entry.mjs",
        groups: [["issue"], ["record"]],
      },
      {
        kind: "different-effect-labels",
        copies: [{ name: "issue" }, { name: "record" }],
      },
    ]);
  });

  it("reports unavailable sources separately and rejects empty or malformed reports without echoing input", async () => {
    const candidates = await checkSkillSources({
      projectRoot: project,
      sources: [{ name: "missing", location: "private-path" }],
    });
    const result = review(JSON.stringify({ candidates }));
    expect(result.status).toBe(1);
    expect(JSON.parse(result.stdout).sources).toEqual([
      { name: "missing", status: "missing" },
    ]);
    expect(result.stdout).not.toContain("private-path");
    for (const input of [
      '{"candidates":[]}',
      "private draft",
      '{"candidates":[{}]}',
    ]) {
      const invalid = review(input);
      expect(invalid.status).toBe(2);
      expect(invalid.stdout).toBe("");
      expect(invalid.stderr).not.toContain("private draft");
    }
  });
});
