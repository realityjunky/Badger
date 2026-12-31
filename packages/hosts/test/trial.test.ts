import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import {
  buildProposal,
  createPackageSnapshot,
  generateFromApprovedProposal,
  hashDirectory,
  initializeState,
  trialRunReportHash,
  validateTrialRunReport,
  type GeneratedPackageFile,
  type TrialRunReport,
} from "@realityjunky/badger";
import {
  commitHostPlan,
  previewInstall,
  registerHost,
  runTrial,
  type HostDescriptor,
  type HostPlan,
  type TrialRunOptions,
  type TrialRunResult,
} from "../src/index.js";

const execute = promisify(execFile);
const cli = path.resolve("dist/src/cli.js");
const folders: string[] = [];
let generated: { packageRoot: string; inventory: GeneratedPackageFile[] };

const sha256 = (value: string | Buffer) =>
  createHash("sha256").update(value).digest("hex");

beforeAll(async () => {
  const project = await fs.mkdtemp(path.join(os.tmpdir(), "badger-trial-pkg-"));
  folders.push(project);
  const skillRoot = path.join(project, "skills", "prepare");
  await fs.mkdir(skillRoot, { recursive: true });
  await fs.writeFile(
    path.join(skillRoot, "SKILL.md"),
    "---\nname: prepare\ndescription: Prepare a report.\n---\n\nPrepare the requested report.\n",
  );
  const planPath = path.join(project, "plan.json");
  await fs.writeFile(
    planPath,
    JSON.stringify(
      {
        schemaVersion: 1,
        goal: "Prepare a reviewed report.",
        skillCreatorIntent: "new-skill",
        defaultLocale: "en",
        skillSources: [{ name: "prepare", location: "skills/prepare" }],
        workflow: {
          kind: "workflow-kernel",
          name: "trial-workflow",
          goal: "Prepare a reviewed report.",
          customNodes: [
            {
              id: "prepare",
              label: "Prepare",
              kind: "action",
              responsibility: "Prepare a report.",
              implementation: {
                skill: "prepare",
                operation: "default",
                scope: "main",
              },
              operations: ["require", "augment", "disable"],
              outputSchemas: [],
              guardrails: [],
            },
          ],
          outputSchemas: [],
        },
      },
      null,
      2,
    ),
  );
  const proposal = await buildProposal({ projectRoot: project, planPath });
  expect(proposal.canInitialize).toBe(true);
  const state = await initializeState({
    projectRoot: project,
    planPath,
    proposalHash: proposal.proposalHash,
    confirmed: true,
  });
  const result = await generateFromApprovedProposal({
    projectRoot: project,
    name: state.name,
    confirmed: true,
  });
  generated = {
    packageRoot: result.generated.packageRoot,
    inventory: result.generated.inventory,
  };
}, 60_000);

afterEach(async () => {
  for (const folder of folders.splice(1))
    await fs.rm(folder, { recursive: true, force: true });
});
afterAll(async () => {
  for (const folder of folders.splice(0))
    await fs.rm(folder, { recursive: true, force: true });
});

async function makeTemp(prefix: string): Promise<string> {
  const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
  folders.push(directory);
  return directory;
}

async function installPackage(
  options: {
    host?: string;
    scope?: "project" | "user";
  } = {},
) {
  const root = await makeTemp("badger-trial-host-");
  const projectRoot = path.join(root, "project");
  const homeRoot = path.join(root, "home");
  await Promise.all([projectRoot, homeRoot].map((dir) => fs.mkdir(dir)));
  const host = options.host ?? "claude";
  const scope = options.scope ?? "project";
  const snapshot = await createPackageSnapshot(
    generated.packageRoot,
    generated.inventory,
  );
  const plan: HostPlan = await previewInstall({
    target: { host, scope, projectRoot, homeRoot },
    publication: {
      workflowId: "trial-workflow",
      publicationId: "publication-1",
      packageHash: snapshot.packageHash,
    },
    snapshot,
    deploymentUrl: "https://badger.example/team",
  });
  await commitHostPlan(plan, { confirmed: true, digest: plan.preview.digest });
  const selectedRoot = scope === "project" ? projectRoot : homeRoot;
  const installedDirectory = path.join(
    selectedRoot,
    host === "claude" ? ".claude/skills" : ".trial/skills",
    "badger-trial-workflow",
  );
  return {
    root,
    projectRoot,
    homeRoot,
    packageHash: snapshot.packageHash,
    installedDirectory,
    script: path.join(installedDirectory, "scripts", "workflow-state.mjs"),
  };
}

async function writeFixture(
  expectations: unknown[],
  options: { timeoutSeconds?: number; inputs?: Record<string, string> } = {},
) {
  const root = await makeTemp("badger-trial-fixture-");
  const inputs = path.join(root, "inputs");
  await fs.mkdir(inputs);
  for (const [name, content] of Object.entries(
    options.inputs ?? { "request.md": "Synthetic quarterly report.\n" },
  )) {
    const target = path.join(inputs, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
  }
  await fs.writeFile(
    path.join(root, "fixture.json"),
    JSON.stringify(
      {
        schema: 1,
        description: "Synthetic quarterly report review",
        expectations,
        ...(options.timeoutSeconds !== undefined
          ? { timeoutSeconds: options.timeoutSeconds }
          : {}),
      },
      null,
      2,
    ),
  );
  return { root, fixtureJson: path.join(root, "fixture.json") };
}

async function writeAgent(body: string): Promise<string> {
  const directory = await makeTemp("badger-trial-agent-");
  const file = path.join(directory, "agent.cjs");
  await fs.writeFile(file, body);
  return file;
}

function adapterAgent(script: string, options: { output?: string } = {}) {
  const output = options.output ?? "Verdict: PASS\n";
  return `
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const script = ${JSON.stringify(script)};
function run(...args) {
  return JSON.parse(execFileSync(process.execPath, [script, ...args, "--json"], {
    cwd: process.cwd(),
    encoding: "utf8",
  }));
}
run("init", "--run-id", "trial-run-1");
run("next");
const started = run("status");
run("record", started.currentNode, JSON.stringify({ summary: "trial" }));
fs.mkdirSync("outputs", { recursive: true });
fs.writeFileSync("outputs/report.md", ${JSON.stringify(output)});
process.stdout.write("trial agent complete\\n");
`;
}

async function snapshotTree(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function visit(directory: string, relative = ""): Promise<void> {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const next = relative ? `${relative}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        result[`${next}/`] = "dir";
        await visit(absolute, next);
      } else if (entry.isFile())
        result[next] = sha256(await fs.readFile(absolute));
    }
  }
  await visit(root);
  return result;
}

async function runCli(
  args: string[],
  options: { env?: NodeJS.ProcessEnv } = {},
): Promise<{ code: number | null; stdout: string; stderr: string }> {
  return execute(process.execPath, [cli, ...args], {
    env: options.env ?? process.env,
  }).then(
    ({ stdout, stderr }) => ({ code: 0, stdout, stderr }),
    (error: { code?: number; stdout?: string; stderr?: string }) => ({
      code: error.code ?? 1,
      stdout: error.stdout ?? "",
      stderr: error.stderr ?? "",
    }),
  );
}

describe("badger-hosts trial", () => {
  it("runs an installed workflow through the script adapter and leaves the project and package byte-identical", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([
      { id: "report", type: "file-exists", path: "outputs/report.md" },
      {
        id: "verdict",
        type: "text-contains",
        path: "outputs/report.md",
        value: "PASS",
      },
      {
        id: "hash",
        type: "file-sha256",
        path: "outputs/report.md",
        value: sha256("Verdict: PASS\n"),
      },
    ]);
    const agent = await writeAgent(adapterAgent(installed.script));
    const reportRoot = path.join(installed.root, "reports");
    const tempRoot = path.join(installed.root, "trial-temp");
    await Promise.all([reportRoot, tempRoot].map((dir) => fs.mkdir(dir)));
    const beforeProject = await snapshotTree(installed.projectRoot);
    const beforePackage = await hashDirectory(installed.installedDirectory);
    const result = await runTrial({
      installed: installed.installedDirectory,
      fixture: fixture.root,
      out: path.join(reportRoot, "report.json"),
      agentCommand: process.execPath,
      args: [agent, "{prompt}"],
      tempRoot,
    });
    expect(result.passed).toBe(true);
    expect(result.tempProjectPath).toBeUndefined();
    expect(await fs.readdir(tempRoot)).toEqual([]);
    const report = validateTrialRunReport(
      JSON.parse(await fs.readFile(result.reportPath, "utf8")),
    );
    expect(report.reportHash).toBe(
      trialRunReportHash(report as unknown as Record<string, unknown>),
    );
    expect(report.schema).toBe(1);
    expect(report.workflow).toEqual({
      name: "trial-workflow",
      packageHash: installed.packageHash,
    });
    expect(report.host).toBe("claude");
    expect(report.fixtureHash).toBe(await hashDirectory(fixture.root));
    expect(report.agent.exitCode).toBe(0);
    expect(report.agent.timedOut).toBe(false);
    expect(report.agent.argv.some((entry) => entry.startsWith("/"))).toBe(
      false,
    );
    expect(report.run?.runId).toBe("trial-run-1");
    expect(report.run?.status).toBe("completed");
    expect(report.run?.nodesVisited).toEqual(["prepare"]);
    expect(report.run?.trajectorySha256).toMatch(/^[a-f0-9]{64}$/u);
    expect(report.artifacts).toEqual([
      {
        path: "outputs/report.md",
        sha256: sha256("Verdict: PASS\n"),
        size: Buffer.byteLength("Verdict: PASS\n"),
      },
    ]);
    expect(report.expectations.map((entry) => entry.pass)).toEqual([
      true,
      true,
      true,
    ]);
    expect(report.transcript.path).toBe("transcript.log");
    expect(report.transcript.truncated).toBe(false);
    const transcript = await fs.readFile(result.transcriptPath);
    expect(sha256(transcript)).toBe(report.transcript.sha256);
    expect(transcript.byteLength).toBe(report.transcript.bytes);
    expect(transcript.toString("utf8")).toContain("trial agent complete");
    expect(await snapshotTree(installed.projectRoot)).toEqual(beforeProject);
    expect(await hashDirectory(installed.installedDirectory)).toBe(
      beforePackage,
    );
  });

  it("records a failed expectation from the command with a non-zero exit", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([
      {
        id: "verdict",
        type: "text-contains",
        path: "outputs/report.md",
        value: "PASS",
      },
    ]);
    const agent = await writeAgent(
      adapterAgent(installed.script, { output: "Verdict: FAIL\n" }),
    );
    const reportRoot = await makeTemp("badger-trial-reports-");
    const result = await runCli([
      "trial",
      "--installed",
      installed.installedDirectory,
      "--fixture",
      fixture.root,
      "--out",
      path.join(reportRoot, "report.json"),
      "--agent-command",
      "node",
      "--arg",
      agent,
      "--arg",
      "{prompt}",
    ]);
    expect(result.code).toBe(1);
    const report = validateTrialRunReport(
      JSON.parse(
        await fs.readFile(result.stdout.trim().split("\n")[0]!, "utf8"),
      ),
    );
    expect(report.agent.exitCode).toBe(0);
    expect(report.expectations).toEqual([
      { id: "verdict", pass: false, observed: "not found" },
    ]);
  });

  it("records a non-zero Agent exit", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([]);
    const agent = await writeAgent(
      'process.stderr.write("agent boom\\n"); process.exit(3);\n',
    );
    const reportRoot = await makeTemp("badger-trial-reports-");
    const out = path.join(reportRoot, "report.json");
    const result = await runCli([
      "trial",
      "--installed",
      installed.installedDirectory,
      "--fixture",
      fixture.root,
      "--out",
      out,
      "--agent-command",
      "node",
      "--arg",
      agent,
      "--arg",
      "{prompt}",
    ]);
    expect(result.code).toBe(1);
    const report = validateTrialRunReport(
      JSON.parse(await fs.readFile(out, "utf8")),
    );
    expect(report.agent.exitCode).toBe(3);
    expect(report.agent.timedOut).toBe(false);
    expect(report.run).toBeNull();
    expect(report.transcript.sha256).toMatch(/^[a-f0-9]{64}$/u);
    const transcript = await fs.readFile(
      path.join(reportRoot, "transcript.log"),
      "utf8",
    );
    expect(transcript).toContain("agent boom");
  });

  it("terminates an Agent that exceeds the timeout", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([], { timeoutSeconds: 1 });
    const agent = await writeAgent("setTimeout(() => {}, 30000);\n");
    const reportRoot = await makeTemp("badger-trial-reports-");
    const out = path.join(reportRoot, "report.json");
    const started = Date.now();
    const result = await runCli([
      "trial",
      "--installed",
      installed.installedDirectory,
      "--fixture",
      fixture.root,
      "--out",
      out,
      "--agent-command",
      "node",
      "--arg",
      agent,
      "--arg",
      "{prompt}",
    ]);
    expect(Date.now() - started).toBeLessThan(10_000);
    expect(result.code).toBe(1);
    const report = validateTrialRunReport(
      JSON.parse(await fs.readFile(out, "utf8")),
    );
    expect(report.agent.timedOut).toBe(true);
    expect(report.agent.exitCode).toBeNull();
    expect(report.run).toBeNull();
  }, 20_000);

  it("keeps the temp project with --keep and prints its path", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture(
      [{ id: "report", type: "file-exists", path: "outputs/report.md" }],
      { inputs: { "request.md": "Synthetic input.\n" } },
    );
    const agent = await writeAgent(adapterAgent(installed.script));
    const reportRoot = await makeTemp("badger-trial-reports-");
    const out = path.join(reportRoot, "report.json");
    const result = await runCli(
      [
        "trial",
        "--installed",
        installed.installedDirectory,
        "--fixture",
        fixture.root,
        "--out",
        out,
        "--agent-command",
        "node",
        "--arg",
        agent,
        "--arg",
        "{prompt}",
        "--keep",
        "--json",
      ],
      { env: process.env },
    );
    expect(result.code).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      reportPath: string;
      transcriptPath: string;
      passed: boolean;
      tempProjectPath?: string;
      report: TrialRunReport;
    };
    expect(payload.passed).toBe(true);
    expect(payload.reportPath).toBe(out);
    expect(payload.transcriptPath).toBe(
      path.join(reportRoot, "transcript.log"),
    );
    expect(payload.tempProjectPath).toBeTruthy();
    const tempProject = payload.tempProjectPath!;
    folders.push(tempProject);
    const prompt = await fs.readFile(
      path.join(tempProject, "prompt.md"),
      "utf8",
    );
    expect(prompt).toContain(
      path.join(installed.installedDirectory, "SKILL.md"),
    );
    expect(prompt).toContain(installed.packageHash);
    expect(prompt).toContain("inputs/request.md");
    expect(prompt).toContain("outputs/");
    expect(
      await fs.readFile(path.join(tempProject, "inputs/request.md"), "utf8"),
    ).toBe("Synthetic input.\n");
    expect(
      await fs.readFile(path.join(tempProject, "outputs/report.md"), "utf8"),
    ).toBe("Verdict: PASS\n");
    expect(validateTrialRunReport(payload.report).reportHash).toBe(
      payload.report.reportHash,
    );
  });

  it("keeps a canary environment value and host paths out of the report and transcript", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([]);
    const canary = "canary-secret-6ca1e2b7";
    const agent = await writeAgent(`
process.stdout.write("env=" + JSON.stringify(process.env) + "\\n");
process.stdout.write("leak=${canary}\\n");
process.stdout.write("cwd=" + process.cwd() + "\\n");
process.stdout.write("agent=" + __filename + "\\n");
`);
    const reportRoot = await makeTemp("badger-trial-reports-");
    const out = path.join(reportRoot, "report.json");
    const result = await runTrial({
      installed: installed.installedDirectory,
      fixture: fixture.root,
      out,
      agentCommand: process.execPath,
      args: [agent, "{prompt}"],
      env: { ...process.env, BADGER_TRIAL_CANARY: canary },
    });
    const reportText = await fs.readFile(out, "utf8");
    const transcript = await fs.readFile(result.transcriptPath, "utf8");
    for (const text of [reportText, transcript]) {
      expect(text).not.toContain(canary);
      expect(text).not.toContain(installed.root);
      expect(text).not.toContain(installed.installedDirectory);
    }
    expect(transcript).toContain("[redacted]");
    expect(transcript).not.toContain("BADGER_TRIAL_CANARY");
    expect(
      result.report.agent.argv.every((entry) => !entry.startsWith("/")),
    ).toBe(true);
  });

  it("truncates oversized transcript streams and records the truncation", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([]);
    const cap = 2 * 1024 * 1024;
    const agent = await writeAgent(`
process.stdout.write(Buffer.alloc(${cap + 4096}, "a"));
process.stdout.write("TAIL-MARKER");
process.stderr.write("stderr-tail\\n");
`);
    const reportRoot = await makeTemp("badger-trial-reports-");
    const out = path.join(reportRoot, "report.json");
    const result = await runTrial({
      installed: installed.installedDirectory,
      fixture: fixture.root,
      out,
      agentCommand: process.execPath,
      args: [agent, "{prompt}"],
    });
    expect(result.passed).toBe(true);
    const report = validateTrialRunReport(result.report);
    expect(report.transcript.truncated).toBe(true);
    const transcript = await fs.readFile(result.transcriptPath);
    expect(transcript.byteLength).toBe(report.transcript.bytes);
    expect(sha256(transcript)).toBe(report.transcript.sha256);
    expect(report.transcript.bytes).toBeLessThan(cap + 4096);
    const text = transcript.toString("utf8");
    expect(text).toContain(`truncated at ${cap} bytes`);
    expect(text).not.toContain("TAIL-MARKER");
    expect(text).toContain("stderr-tail");
    expect(Buffer.byteLength(await fs.readFile(out))).toBeLessThan(64 * 1024);
  });

  it("uses the descriptor trial template for the argv form without --agent-command", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([
      { id: "report", type: "file-exists", path: "outputs/report.md" },
    ]);
    const bin = path.join(installed.root, "bin");
    await fs.mkdir(bin);
    const claudePath = path.join(bin, "claude");
    await fs.writeFile(
      claudePath,
      `#!/usr/bin/env node
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] !== "-p" || !args[1]) {
  process.stderr.write("expected -p <prompt>\\n");
  process.exit(2);
}
const prompt = fs.readFileSync(args[1], "utf8");
if (!prompt.includes("Installed entry Skill:") ||
    !prompt.includes(${JSON.stringify(installed.packageHash)}) ||
    !prompt.includes("inputs/request.md") ||
    !prompt.includes("outputs/")) {
  process.stderr.write("prompt is missing trial details\\n");
  process.exit(3);
}
const script = ${JSON.stringify(installed.script)};
const run = (...scriptArgs) => JSON.parse(execFileSync(process.execPath, [script, ...scriptArgs, "--json"], {
  cwd: process.cwd(),
  encoding: "utf8",
}));
run("init", "--run-id", "descriptor-argv");
run("next");
const status = run("status");
run("record", status.currentNode, JSON.stringify({ summary: "descriptor" }));
fs.writeFileSync("outputs/report.md", "Verdict: PASS\\n");
process.stdout.write("descriptor argv complete\\n");
`,
    );
    await fs.chmod(claudePath, 0o755);
    const reportRoot = await makeTemp("badger-trial-reports-");
    const out = path.join(reportRoot, "report.json");
    const result = await runCli(
      [
        "trial",
        "--installed",
        installed.installedDirectory,
        "--fixture",
        fixture.root,
        "--out",
        out,
        "--json",
      ],
      {
        env: {
          ...process.env,
          PATH: `${bin}${path.delimiter}${process.env.PATH ?? ""}`,
        },
      },
    );
    expect(result.stderr).toBe("");
    expect(result.code).toBe(0);
    const payload = JSON.parse(result.stdout) as {
      report: TrialRunReport;
      passed: boolean;
    };
    expect(payload.passed).toBe(true);
    const report = validateTrialRunReport(payload.report);
    expect(report.agent.argv).toEqual(["claude", "-p", "{prompt}"]);
    expect(report.run?.nodesVisited).toEqual(["prepare"]);
  });

  it("uses a registered descriptor trial template for the stdin form", async () => {
    const installed = await installPackage();
    const stub = await writeAgent(`
const { execFileSync } = require("node:child_process");
const fs = require("node:fs");
let prompt = "";
process.stdin.setEncoding("utf8");
process.stdin.on("data", (chunk) => { prompt += chunk; });
process.stdin.on("end", () => {
  if (!prompt.includes("Installed entry Skill:") ||
      !prompt.includes("inputs/request.md") ||
      !prompt.includes("outputs/")) {
    process.stderr.write("stdin prompt missing details\\n");
    process.exit(3);
  }
  const script = ${JSON.stringify(installed.script)};
  const run = (...args) => JSON.parse(execFileSync(process.execPath, [script, ...args, "--json"], {
    cwd: process.cwd(),
    encoding: "utf8",
  }));
  run("init", "--run-id", "descriptor-stdin");
  run("next");
  const status = run("status");
  run("record", status.currentNode, JSON.stringify({ summary: "stdin" }));
  fs.writeFileSync("outputs/report.md", "Verdict: PASS\\n");
  process.stdout.write("stdin-prompt-ok\\n");
});
`);
    const descriptor: HostDescriptor = {
      id: "trial-stdin-host",
      displayName: "Trial Stdin Host",
      scopes: ["project"],
      skillsDirectory: () => ".trial/skills",
      tokenForwarding: "none",
      trial: { argv: [process.execPath, stub], prompt: "stdin" },
    };
    const unregister = registerHost(descriptor);
    try {
      const projectRoot = path.join(installed.root, "stdin-project");
      const homeRoot = path.join(installed.root, "stdin-home");
      await Promise.all([projectRoot, homeRoot].map((dir) => fs.mkdir(dir)));
      const snapshot = await createPackageSnapshot(
        generated.packageRoot,
        generated.inventory,
      );
      const plan = await previewInstall({
        target: {
          host: descriptor.id,
          scope: "project",
          projectRoot,
          homeRoot,
        },
        publication: {
          workflowId: "trial-workflow",
          publicationId: "publication-1",
          packageHash: snapshot.packageHash,
        },
        snapshot,
        deploymentUrl: "https://badger.example/team",
      });
      await commitHostPlan(plan, {
        confirmed: true,
        digest: plan.preview.digest,
      });
      const fixture = await writeFixture([
        { id: "report", type: "file-exists", path: "outputs/report.md" },
      ]);
      const reportRoot = await makeTemp("badger-trial-reports-");
      const out = path.join(reportRoot, "report.json");
      const result: TrialRunResult = await runTrial({
        installed: path.join(
          projectRoot,
          ".trial",
          "skills",
          "badger-trial-workflow",
        ),
        fixture: fixture.root,
        out,
      });
      expect(result.passed).toBe(true);
      const report = validateTrialRunReport(result.report);
      expect(report.host).toBe("trial-stdin-host");
      expect(report.agent.argv.every((entry) => !entry.startsWith("/"))).toBe(
        true,
      );
      expect(await fs.readFile(result.transcriptPath, "utf8")).toContain(
        "stdin-prompt-ok",
      );
    } finally {
      unregister();
    }
  });

  it("uses a skills directory as --installed", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([
      { id: "report", type: "file-exists", path: "outputs/report.md" },
    ]);
    const agent = await writeAgent(adapterAgent(installed.script));
    const reportRoot = await makeTemp("badger-trial-reports-");
    const options: TrialRunOptions = {
      installed: path.dirname(installed.installedDirectory),
      fixture: fixture.root,
      out: path.join(reportRoot, "report.json"),
      agentCommand: process.execPath,
      args: [agent, "{prompt}"],
    };
    const result = await runTrial(options);
    expect(result.passed).toBe(true);
  });

  it("refuses a modified installed package before running", async () => {
    const installed = await installPackage();
    const fixture = await writeFixture([]);
    await fs.appendFile(
      path.join(installed.installedDirectory, "SKILL.md"),
      "\nmodified\n",
    );
    await expect(
      runTrial({
        installed: installed.installedDirectory,
        fixture: fixture.root,
        out: path.join(installed.root, "report.json"),
        agentCommand: process.execPath,
        args: ["-e", "process.exit(0)"],
      }),
    ).rejects.toThrow(/modified or are unowned/u);
  });
});
