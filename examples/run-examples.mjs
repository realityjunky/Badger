#!/usr/bin/env node
// Builds and runs every runnable example workflow in a throwaway directory.
// It never writes inside the repository: both temporary projects and the
// trial report live under the operating system's temp directory.
import { spawnSync } from "node:child_process";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "..",
);
const workflowsRoot = path.join(repoRoot, "examples", "workflows");
const badgerCli = path.join(repoRoot, "packages", "kernel", "bin", "badger.js");
const hostsCli = path.join(
  repoRoot,
  "packages",
  "hosts",
  "dist",
  "src",
  "cli.js",
);

function commandLabel(args) {
  return ["node", ...args.map((arg) => path.basename(arg))].join(" ");
}

function runNode(args, options = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd: options.cwd ?? repoRoot,
    encoding: "utf8",
    timeout: options.timeoutMs ?? 180_000,
    env: {
      ...process.env,
      BADGER_TELEMETRY: "0",
    },
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    const detail = (result.stderr || result.stdout || "").trim();
    throw new Error(
      `${commandLabel(args)} exited with ${result.status}${detail ? `: ${detail}` : ""}`,
    );
  }
  return result.stdout;
}

function runJson(args, options) {
  const stdout = runNode(args, options);
  try {
    return JSON.parse(stdout);
  } catch (error) {
    throw new Error(
      `${commandLabel(args)} did not print JSON: ${error instanceof Error ? error.message : String(error)}`,
    );
  }
}

async function listExamples(selected) {
  const entries = await fs.readdir(workflowsRoot, { withFileTypes: true });
  const available = entries
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
  if (selected.length === 0) return available;
  for (const name of selected)
    if (!available.includes(name))
      throw new Error(
        `Unknown example "${name}". Available: ${available.join(", ")}`,
      );
  return selected;
}

async function readPlan(exampleDir) {
  return JSON.parse(
    await fs.readFile(path.join(exampleDir, "plan.json"), "utf8"),
  );
}

async function runCreate(projectDir, exampleDir, plan) {
  const workflowName = plan.workflow.name;
  await fs.mkdir(path.join(projectDir, "skills"), { recursive: true });
  const skillArguments = [];
  for (const source of plan.skillSources ?? []) {
    const sourceDir = path.join(exampleDir, source.location);
    const targetDir = path.join(projectDir, source.location);
    await fs.mkdir(path.dirname(targetDir), { recursive: true });
    await fs.cp(sourceDir, targetDir, { recursive: true });
    skillArguments.push("--skill", `${source.name}=${source.location}`);
  }
  await fs.copyFile(
    path.join(exampleDir, "plan.json"),
    path.join(projectDir, "plan.json"),
  );
  runJson([
    badgerCli,
    "create",
    "start",
    "--project",
    projectDir,
    "--document",
    path.join(exampleDir, "source", "SOP.md"),
    ...skillArguments,
    "--name",
    workflowName,
    "--json",
  ]);

  const planPreview = runJson([
    badgerCli,
    "create",
    "plan",
    "--project",
    projectDir,
    "--file",
    "plan.json",
    "--json",
  ]);
  if (!planPreview.canInitialize)
    throw new Error(
      `plan preview is blocked: ${(planPreview.blockers ?? []).join("; ")}`,
    );
  runJson([
    badgerCli,
    "create",
    "plan",
    "--project",
    projectDir,
    "--file",
    "plan.json",
    "--proposal",
    planPreview.proposalHash,
    "--confirm",
    "--json",
  ]);

  const scaffoldPreview = runJson([
    badgerCli,
    "create",
    "scaffold",
    "--project",
    projectDir,
    "--json",
  ]);
  runJson([
    badgerCli,
    "create",
    "scaffold",
    "--project",
    projectDir,
    "--digest",
    scaffoldPreview.digest,
    "--confirm",
    "--json",
  ]);

  const authoring = runJson([
    badgerCli,
    "create",
    "authoring",
    "--project",
    projectDir,
    "--json",
  ]);
  const authoringDirectory = path.join(
    projectDir,
    ".badger",
    "create",
    "authoring",
  );
  await fs.mkdir(authoringDirectory, { recursive: true });
  for (const lane of authoring.lanes) {
    const relativeFile = `.badger/create/authoring/${lane.id}.json`;
    await fs.copyFile(
      path.join(exampleDir, "authoring", `${lane.id}.json`),
      path.join(projectDir, relativeFile),
    );
    const recordPreview = runJson([
      badgerCli,
      "create",
      "record",
      "--project",
      projectDir,
      "--lane",
      lane.id,
      "--file",
      relativeFile,
      "--json",
    ]);
    runJson([
      badgerCli,
      "create",
      "record",
      "--project",
      projectDir,
      "--lane",
      lane.id,
      "--file",
      relativeFile,
      "--expected-revision",
      String(recordPreview.expectedRevision),
      "--digest",
      recordPreview.digest,
      "--confirm",
      "--json",
    ]);
  }

  const assemblePreview = runJson([
    badgerCli,
    "create",
    "assemble",
    "--project",
    projectDir,
    "--json",
  ]);
  runJson([
    badgerCli,
    "create",
    "assemble",
    "--project",
    projectDir,
    "--digest",
    assemblePreview.digest,
    "--confirm",
    "--json",
  ]);

  const evaluated = runJson([
    badgerCli,
    "create",
    "evaluate",
    "--project",
    projectDir,
    "--json",
  ]);
  if (!evaluated.passed)
    throw new Error(
      `evaluation failed: ${(evaluated.blockers ?? []).join("; ") || "no blocker detail"}`,
    );

  const approvePreview = runJson([
    badgerCli,
    "create",
    "approve",
    "--project",
    projectDir,
    "--reviewer",
    "example-reviewer",
    "--json",
  ]);
  runJson([
    badgerCli,
    "create",
    "approve",
    "--project",
    projectDir,
    "--reviewer",
    "example-reviewer",
    "--digest",
    approvePreview.digest,
    "--confirm",
    "--json",
  ]);

  const publishPreview = runJson([
    badgerCli,
    "create",
    "publish",
    "--project",
    projectDir,
    "--json",
  ]);
  runJson([
    badgerCli,
    "create",
    "publish",
    "--project",
    projectDir,
    "--digest",
    publishPreview.digest,
    "--confirm",
    "--json",
  ]);
}

async function installBundle(tempRoot, workflowName) {
  const bundlePath = path.join(tempRoot, `${workflowName}.badgerpkg`);
  runJson([
    badgerCli,
    "bundle",
    workflowName,
    "--project",
    path.join(tempRoot, "create", "project"),
    "--out",
    bundlePath,
    "--confirm",
    "--json",
  ]);
  const installRoot = path.join(tempRoot, "install");
  const projectDir = path.join(installRoot, "project");
  const homeDir = path.join(installRoot, "home");
  await Promise.all([
    fs.mkdir(projectDir, { recursive: true }),
    fs.mkdir(homeDir, { recursive: true }),
  ]);
  const preview = runJson([
    hostsCli,
    "preview-install",
    "--bundle",
    bundlePath,
    "--host",
    "generic",
    "--scope",
    "project",
    "--project",
    projectDir,
    "--home",
    homeDir,
    "--skills-dir",
    ".skills",
    "--json",
  ]);
  const committed = runJson([
    hostsCli,
    "commit",
    "--plan",
    preview.planFile,
    "--digest",
    preview.preview.digest,
    "--confirm",
  ]);
  return { projectDir, packageDirectory: committed.packageDirectory };
}

async function runTrialPhase(tempRoot, exampleDir, workflowName, install) {
  const reportDir = path.join(tempRoot, "trial");
  await fs.mkdir(reportDir, { recursive: true });
  const args = [
    hostsCli,
    "trial",
    "--installed",
    path.join(install.projectDir, ".skills"),
    "--fixture",
    path.join(exampleDir, "fixture"),
    "--out",
    path.join(reportDir, "report.json"),
    "--host",
    "generic",
    "--agent-command",
    process.execPath,
    "--arg",
    path.join(exampleDir, "agent.mjs"),
    "--arg",
    "{prompt}",
    "--timeout-seconds",
    "120",
    "--json",
  ];
  const processResult = spawnSync(process.execPath, args, {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 180_000,
    env: { ...process.env, BADGER_TELEMETRY: "0" },
  });
  if (processResult.error) throw processResult.error;
  let trial;
  try {
    trial = JSON.parse(processResult.stdout);
  } catch {
    const detail = (processResult.stderr || processResult.stdout || "").trim();
    throw new Error(
      `${commandLabel(args)} exited with ${processResult.status}: ${detail}`,
    );
  }
  const report = trial.report;
  const expectations = report.expectations ?? [];
  const failed = expectations.filter((expectation) => !expectation.pass);
  if (processResult.status !== 0 || !trial.passed || failed.length > 0) {
    const details = failed
      .map(
        (expectation) =>
          `${expectation.id} (observed ${JSON.stringify(expectation.observed)})`,
      )
      .join(", ");
    const agent = report.agent ?? {};
    let transcript = "";
    try {
      const text = await fs.readFile(trial.transcriptPath, "utf8");
      transcript = `\n--- trial transcript (tail) ---\n${text.slice(-4000)}`;
    } catch {
      // The transcript is best-effort failure detail.
    }
    throw new Error(
      (failed.length > 0
        ? `expectations failed for ${workflowName}: ${details}`
        : `trial for ${workflowName} failed: agent exit ${agent.exitCode}, timedOut ${agent.timedOut}`) +
        transcript,
    );
  }
  return {
    expectations: expectations.length,
    packageHash: report.workflow?.packageHash ?? "",
    runStatus: report.run?.status ?? "unknown",
  };
}

async function runExample(name) {
  const exampleDir = path.join(workflowsRoot, name);
  const plan = await readPlan(exampleDir);
  const workflowName = plan.workflow.name;
  const tempRoot = await fs.mkdtemp(
    path.join(os.tmpdir(), `badger-example-${name}-`),
  );
  let phase = "create";
  try {
    const projectDir = path.join(tempRoot, "create", "project");
    await fs.mkdir(projectDir, { recursive: true });

    phase = "create";
    await runCreate(projectDir, exampleDir, plan);
    phase = "install";
    const install = await installBundle(tempRoot, workflowName);
    phase = "trial";
    const trial = await runTrialPhase(
      tempRoot,
      exampleDir,
      workflowName,
      install,
    );
    return {
      name,
      ok: true,
      expectations: trial.expectations,
      packageHash: trial.packageHash,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    return { name, ok: false, phase, message };
  } finally {
    await fs.rm(tempRoot, { recursive: true, force: true });
  }
}

const selected = process.argv.slice(2);
const names = await listExamples(selected);
let failures = 0;
for (const name of names) {
  const result = await runExample(name);
  if (result.ok) {
    process.stdout.write(
      `${result.name}: passed (${result.expectations}/${result.expectations} expectations, package ${result.packageHash.slice(0, 12)})\n`,
    );
  } else {
    failures += 1;
    process.stderr.write(
      `${result.name}: failed in ${result.phase}: ${result.message}\n`,
    );
  }
}
if (failures > 0) {
  process.stderr.write(
    `${failures} of ${names.length} example${names.length === 1 ? "" : "s"} failed\n`,
  );
  process.exitCode = 1;
}
