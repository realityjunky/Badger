import { afterEach, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import {
  createPackageSnapshot,
  createWorkflowBundle,
  generatePackage,
  hashDirectory,
  normalizeWorkflow,
  readWorkflowBundle,
  type FactoryPlan,
  type FactoryProposal,
  type WorkflowInput,
} from "@realityjunky/badger";

const execute = promisify(execFile);
const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0))
    await fs.rm(folder, { recursive: true, force: true });
});

const workflowName = "conformance-workflow";
const cli = path.resolve("dist/src/cli.js");
const nodeDirectory = path.dirname(process.execPath);

function workflowFixture(): { plan: FactoryPlan; proposal: FactoryProposal } {
  const input: WorkflowInput = {
    kind: "workflow-kernel",
    name: workflowName,
    goal: "Prove a bundled workflow runs with only Node.",
    customNodes: [
      {
        id: "prepare",
        label: "Prepare",
        kind: "action",
        responsibility: "Write the required result artifact.",
        implementation: {
          skill: "prepare-skill",
          operation: "default",
          scope: "main",
        },
        operations: ["require", "augment", "disable"],
        outputSchemas: ["prepare.v1"],
        guardrails: [],
      },
    ],
    outputSchemas: [
      {
        id: "prepare.v1",
        description: "Preparation output.",
        artifacts: [
          {
            id: "result",
            kind: "file",
            required: true,
            paths: ["result.txt"],
            validations: ["artifact-exists"],
          },
        ],
        evidence: [{ id: "summary", required: true }],
      },
    ],
  };
  const normalized = normalizeWorkflow(input);
  return {
    plan: {
      schemaVersion: 1,
      goal: input.goal,
      skillCreatorIntent: "new-skill",
      skillSources: [],
      workflow: input,
      defaultLocale: "en",
    },
    proposal: {
      schemaVersion: 1,
      name: normalized.protocol.name,
      goal: normalized.protocol.goal,
      intent: "new-skill",
      planHash: "plan-hash",
      proposalHash: "proposal-hash",
      workflow: normalized.protocol,
      candidates: [],
      blockers: [],
      warnings: [],
      canInitialize: true,
    },
  };
}

async function filesUnder(directory: string): Promise<string[]> {
  const files: string[] = [];
  async function walk(current: string, prefix: string) {
    let entries;
    try {
      entries = await fs.readdir(current, { withFileTypes: true });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
      throw error;
    }
    for (const entry of entries) {
      const relative = prefix ? `${prefix}/${entry.name}` : entry.name;
      if (entry.isDirectory())
        await walk(path.join(current, entry.name), relative);
      else files.push(relative);
    }
  }
  await walk(directory, "");
  return files.sort();
}

it("installs a bundle, runs a full Run with only Node, and restores the directory on uninstall", async () => {
  const root = await fs.realpath(
    await fs.mkdtemp(path.join(os.tmpdir(), "badger-conformance-")),
  );
  folders.push(root);
  const project = path.join(root, "project");
  const home = path.join(root, "home");
  const generatedDirectory = path.join(root, "generated");
  const bundleFile = path.join(root, "conformance.badgerpkg");
  await Promise.all([project, home].map((directory) => fs.mkdir(directory)));
  expect(project.startsWith(process.cwd() + path.sep)).toBe(false);

  const fixture = workflowFixture();
  const generated = await generatePackage({
    ...fixture,
    destination: generatedDirectory,
    projectRoot: root,
  });
  const snapshot = await createPackageSnapshot(
    generated.packageRoot,
    generated.inventory,
  );
  const bundle = createWorkflowBundle(snapshot, workflowName);
  await fs.writeFile(bundleFile, bundle.bytes);
  const read = readWorkflowBundle(await fs.readFile(bundleFile));
  expect(read.bundleHash).toBe(bundle.bundle.bundleHash);
  expect(read.manifest.workflow.name).toBe(workflowName);

  const networkMarker = path.join(root, "network-attempted");
  const networkStub = path.join(root, "no-network.mjs");
  await fs.writeFile(
    networkStub,
    `import { writeFileSync } from "node:fs";\n` +
      `globalThis.fetch = () => {\n` +
      `  writeFileSync(${JSON.stringify(networkMarker)}, "fetch called\\n");\n` +
      `  throw new Error("Network access is unavailable");\n` +
      `};\n`,
  );
  const environment: NodeJS.ProcessEnv = { PATH: nodeDirectory };
  const node = (args: string[]) =>
    execute(
      process.execPath,
      ["--import", pathToFileURL(networkStub).href, ...args],
      {
        cwd: project,
        env: environment,
      },
    );

  const preview = JSON.parse(
    (
      await node([
        cli,
        "preview-install",
        "--bundle",
        bundleFile,
        "--host",
        "claude",
        "--scope",
        "project",
        "--project",
        project,
        "--home",
        home,
      ])
    ).stdout,
  ) as {
    preview: {
      action: string;
      source: string;
      bundleHash: string;
      packageDirectory: string;
      configuration: string;
      digest: string;
    };
    planFile: string;
  };
  expect(preview.preview).toMatchObject({
    action: "install",
    source: "bundle",
    bundleHash: bundle.bundle.bundleHash,
    configuration: "",
  });
  expect(preview.preview.packageDirectory).toBe(
    path.join(project, ".claude", "skills", `badger-${workflowName}`),
  );
  await node([
    cli,
    "commit",
    "--plan",
    preview.planFile,
    "--digest",
    preview.preview.digest,
    "--confirm",
  ]);
  await expect(fs.stat(networkMarker)).rejects.toMatchObject({
    code: "ENOENT",
  });
  await expect(fs.stat(path.join(project, ".mcp.json"))).rejects.toMatchObject({
    code: "ENOENT",
  });

  const installedPackage = preview.preview.packageDirectory;
  expect(await hashDirectory(installedPackage)).toBe(snapshot.packageHash);
  const script = path.join(installedPackage, "scripts", "workflow-state.mjs");
  const runId = "conformance-run";
  const adapter = async (command: string, ...args: string[]) =>
    JSON.parse(
      (
        await node([
          script,
          command,
          ...args,
          "--project",
          project,
          "--run-id",
          runId,
          "--json",
        ])
      ).stdout,
    );

  const started = (await adapter("init")) as {
    runId: string;
    currentNode: string;
    pendingAction: { id: string; type: string };
  };
  expect(started).toMatchObject({
    runId,
    currentNode: "prepare",
    pendingAction: { type: "invoke_skill" },
  });
  const next = (await adapter("next")) as {
    status: string;
    runId: string;
    currentNode: string;
    pendingAction: { id: string };
  };
  expect(next).toMatchObject({
    status: "waiting",
    runId,
    currentNode: "prepare",
  });
  expect(next.pendingAction.id).toBe(started.pendingAction.id);

  const runDirectory = path.join(project, ".badger", "runs", runId);
  await fs.writeFile(path.join(runDirectory, "result.txt"), "ready\n");
  const recorded = (await adapter(
    "record",
    "prepare",
    JSON.stringify({ summary: "Prepared the conformance result." }),
  )) as { disposition: string; blockers?: string[] };
  expect(recorded.disposition).toBe("done");
  expect(recorded.blockers ?? []).toEqual([]);

  const status = (await adapter("status")) as {
    status: string;
    completedNodes: string[];
    evidence: { prepare?: { summary?: string } };
    execution: { packageHash: string; runtimeBuildId: string };
    findings: Array<{ code: string }>;
  };
  expect(status).toMatchObject({
    status: "completed",
    completedNodes: ["prepare"],
    evidence: { prepare: { summary: "Prepared the conformance result." } },
    findings: [],
  });
  expect(status.execution.runtimeBuildId).toMatch(/^badger-runtime-/u);
  expect(status.execution.packageHash).toMatch(/^[a-f0-9]{64}$/u);
  const state = JSON.parse(
    await fs.readFile(
      path.join(runDirectory, ".badger", "run-state.json"),
      "utf8",
    ),
  ) as {
    status: string;
    currentStep: unknown;
    pending: unknown;
    skill: string;
    skillHash: string;
    runtimeIdentity: { packageHash: string };
  };
  expect(state).toMatchObject({
    status: "completed",
    currentStep: null,
    pending: null,
    skill: workflowName,
    skillHash: status.execution.packageHash,
    runtimeIdentity: { packageHash: status.execution.packageHash },
  });
  await expect(
    fs.readFile(path.join(runDirectory, "result.txt"), "utf8"),
  ).resolves.toBe("ready\n");
  expect(
    JSON.parse(
      await fs.readFile(
        path.join(runDirectory, ".badger", "artifacts.json"),
        "utf8",
      ),
    ),
  ).toEqual({});
  await expect(fs.stat(networkMarker)).rejects.toMatchObject({
    code: "ENOENT",
  });

  const uninstall = JSON.parse(
    (
      await node([
        cli,
        "preview-uninstall",
        "--workflow",
        workflowName,
        "--host",
        "claude",
        "--scope",
        "project",
        "--project",
        project,
        "--home",
        home,
      ])
    ).stdout,
  ) as {
    preview: { digest: string; source: string; bundleHash: string };
    planFile: string;
  };
  expect(uninstall.preview).toMatchObject({
    source: "bundle",
    bundleHash: bundle.bundle.bundleHash,
  });
  await node([
    cli,
    "commit",
    "--plan",
    uninstall.planFile,
    "--digest",
    uninstall.preview.digest,
    "--confirm",
  ]);
  await expect(fs.stat(installedPackage)).rejects.toMatchObject({
    code: "ENOENT",
  });
  await expect(
    fs.stat(path.join(project, ".badger", "hosts", "claude.json")),
  ).rejects.toMatchObject({ code: "ENOENT" });
  expect(await filesUnder(home)).toEqual([]);
  const remaining = await filesUnder(project);
  expect(
    remaining.every((file) => file.startsWith(".badger/runs/conformance-run/")),
  ).toBe(true);
  for (const expected of [
    ".badger/runs/conformance-run/.badger/artifacts.json",
    ".badger/runs/conformance-run/.badger/run-state.json",
    ".badger/runs/conformance-run/.badger/runs/conformance-workflow/state.json",
    `.badger/runs/conformance-run/.badger/skill-snapshots/${status.execution.packageHash}/package.json`,
    `.badger/runs/conformance-run/.badger/skill-snapshots/${status.execution.packageHash}/sha256`,
    ".badger/runs/conformance-run/.badger/trajectory.jsonl",
    ".badger/runs/conformance-run/result.txt",
  ])
    expect(remaining).toContain(expected);
  expect(
    remaining.filter((file) =>
      file.startsWith(".badger/runs/conformance-run/.badger/revision-claims/"),
    ),
  ).toHaveLength(1);
  expect(await fs.readdir(path.join(project, ".claude", "skills"))).toEqual([]);
  expect(await fs.readdir(path.join(project, ".badger", "hosts"))).toEqual([]);
  await expect(fs.stat(networkMarker)).rejects.toMatchObject({
    code: "ENOENT",
  });
}, 60_000);
