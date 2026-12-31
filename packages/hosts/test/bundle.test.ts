import { afterEach, expect, it, vi } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { gunzipSync, gzipSync } from "node:zlib";
import {
  canonicalHash,
  createPackageSnapshot,
  createWorkflowBundle,
  hashDirectory,
  readWorkflowBundle,
  workflowRuntimePin,
} from "@realityjunky/badger";
import {
  commitHostPlan,
  hosts,
  previewBundleInstall,
  previewUninstall,
  resolveHost,
  type HostPlan,
  type HostTarget,
} from "../src/index.js";

const folders: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  for (const folder of folders.splice(0))
    await fs.rm(folder, { recursive: true, force: true });
});

const workflowName = "bundle-workflow";
const skillText =
  "---\nname: bundle-workflow\ndescription: A bundled example.\n---\n\n# Bundled example\n";

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "badger-hosts-bundle-"));
  folders.push(root);
  const projectRoot = path.join(root, "project");
  const homeRoot = path.join(root, "home");
  const published = path.join(root, "published");
  await Promise.all([projectRoot, homeRoot, published].map((p) => fs.mkdir(p)));
  const files = new Map<string, string>([
    ["SKILL.md", skillText],
    [
      "reference/eval-manifest.json",
      JSON.stringify({ runtimeCompatibility: workflowRuntimePin(2) }),
    ],
    [
      "reference/workflow-protocol.json",
      JSON.stringify({
        schemaVersion: 2,
        kind: "workflow-kernel",
        name: workflowName,
      }),
    ],
  ]);
  const inventory = [];
  for (const [name, content] of files) {
    const target = path.join(published, name);
    await fs.mkdir(path.dirname(target), { recursive: true });
    await fs.writeFile(target, content);
    inventory.push({
      path: name,
      bytes: Buffer.byteLength(content),
      sha256: createHash("sha256").update(content).digest("hex"),
      owner: "auto" as const,
    });
  }
  const snapshot = await createPackageSnapshot(published, inventory);
  const { bytes, bundle } = createWorkflowBundle(snapshot, workflowName);
  return { root, projectRoot, homeRoot, snapshot, bytes, bundle };
}

function stubNetwork() {
  const fetchStub = vi.fn(() => {
    throw new Error("Network access is unavailable");
  });
  vi.stubGlobal("fetch", fetchStub);
  return fetchStub;
}

function targetFor(
  host: string,
  scope: "project" | "user",
  sample: { projectRoot: string; homeRoot: string },
): HostTarget {
  return {
    host,
    scope,
    projectRoot: sample.projectRoot,
    homeRoot: sample.homeRoot,
    ...(host === "generic"
      ? { skillsDir: ".skills", mcpJson: ".mcp.json" }
      : {}),
  };
}

function rootsOf(
  scope: "project" | "user",
  sample: {
    projectRoot: string;
    homeRoot: string;
  },
) {
  const root = scope === "project" ? sample.projectRoot : sample.homeRoot;
  return {
    root,
    roots: {
      projectRoot: sample.projectRoot,
      homeRoot: sample.homeRoot,
    },
  };
}

const commit = (plan: HostPlan) =>
  commitHostPlan(plan, { confirmed: true, digest: plan.preview.digest });

it.each(
  hosts.flatMap((host) =>
    host.scopes.map((scope) => [host.id, host, scope] as const),
  ),
)(
  "round-trips a skills-only bundle install on %s in %s scope without network or configuration changes",
  async (hostId, descriptor, scope) => {
    const fetchStub = stubNetwork();
    const sample = await fixture();
    const target = targetFor(hostId, scope, sample);
    const { root, roots } = rootsOf(scope, sample);
    const notes = "Keep these unrelated notes.\n";
    await fs.writeFile(path.join(sample.projectRoot, "notes.txt"), notes);
    await fs.writeFile(path.join(sample.homeRoot, "notes.txt"), notes);
    const configRelative = descriptor.mcp?.configurationPath(scope, roots);
    const configPath =
      configRelative === undefined
        ? undefined
        : path.resolve(root, configRelative);
    const configText =
      descriptor.mcp?.format === "toml"
        ? `model = "keep-me"\n[mcp_servers.personal]\ncommand = "personal-mcp"\n`
        : `{\n  "mcpServers": { "personal": { "command": "personal-mcp" } },\n  "editorSetting": true\n}\n`;
    if (configPath) {
      await fs.mkdir(path.dirname(configPath), { recursive: true });
      await fs.writeFile(configPath, configText);
    }
    const skillsDirectory = path.resolve(
      root,
      descriptor.skillsDirectory(scope, {
        ...roots,
        ...(hostId === "generic" ? { skillsDir: ".skills" } : {}),
      }),
    );
    await fs.mkdir(skillsDirectory, { recursive: true });
    await fs.writeFile(
      path.join(skillsDirectory, "personal-skill.md"),
      "personal\n",
    );
    const packageDirectory = path.join(
      skillsDirectory,
      `badger-${workflowName}`,
    );

    const plan = await previewBundleInstall({
      target,
      bundle: sample.bundle,
    });
    expect(plan.preview).toMatchObject({
      action: "install",
      source: "bundle",
      bundleHash: sample.bundle.bundleHash,
      publication: {
        workflowId: workflowName,
        publicationId: `bundle-${sample.bundle.bundleHash.slice(0, 16)}`,
        packageHash: sample.snapshot.packageHash,
      },
      packageDirectory,
      configuration: "",
      runtimeCompatibility: workflowRuntimePin(2),
    });
    expect(plan.preview.reusesExistingMcp).toBeUndefined();
    for (const operation of plan.preview.operations)
      if (configPath) expect(operation.path).not.toBe(configPath);
    const install = await commit(plan);
    expect(install).toEqual({
      packageDirectory,
      packageHash: sample.snapshot.packageHash,
      action: "install",
    });
    expect(await hashDirectory(packageDirectory)).toBe(
      sample.snapshot.packageHash,
    );
    const registryFile = path.join(root, ".badger", "hosts", `${hostId}.json`);
    const registry = JSON.parse(await fs.readFile(registryFile, "utf8")) as {
      configuration: unknown;
      packages: Record<string, Record<string, unknown>>;
    };
    expect(registry.configuration).toBeNull();
    expect(registry.packages[workflowName]).toMatchObject({
      workflowId: workflowName,
      publicationId: plan.preview.publication.publicationId,
      packageHash: sample.snapshot.packageHash,
      source: "bundle",
      bundleHash: sample.bundle.bundleHash,
    });
    if (configPath)
      expect(await fs.readFile(configPath, "utf8")).toBe(configText);
    expect(
      await fs.readFile(path.join(sample.projectRoot, "notes.txt"), "utf8"),
    ).toBe(notes);
    expect(
      await fs.readFile(path.join(sample.homeRoot, "notes.txt"), "utf8"),
    ).toBe(notes);

    const uninstall = await previewUninstall({
      target,
      workflowId: workflowName,
    });
    expect(uninstall.preview).toMatchObject({
      action: "uninstall",
      source: "bundle",
      bundleHash: sample.bundle.bundleHash,
      publication: {
        workflowId: workflowName,
        packageHash: sample.snapshot.packageHash,
      },
    });
    await commit(uninstall);
    await expect(fs.stat(packageDirectory)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(fs.stat(registryFile)).rejects.toMatchObject({
      code: "ENOENT",
    });
    if (configPath)
      expect(await fs.readFile(configPath, "utf8")).toBe(configText);
    expect(
      await fs.readFile(
        path.join(skillsDirectory, "personal-skill.md"),
        "utf8",
      ),
    ).toBe("personal\n");
    expect(
      await fs.readFile(path.join(sample.projectRoot, "notes.txt"), "utf8"),
    ).toBe(notes);
    expect(
      await fs.readFile(path.join(sample.homeRoot, "notes.txt"), "utf8"),
    ).toBe(notes);
    expect(fetchStub).not.toHaveBeenCalled();
  },
);

it("refuses a modified file, manifest field, or extra file before any destination write and names the path", async () => {
  const sample = await fixture();
  const target = targetFor("claude", "project", sample);
  const expectUntouched = async () => {
    expect(await fs.readdir(sample.projectRoot)).toEqual([]);
    expect(await fs.readdir(sample.homeRoot)).toEqual([]);
  };

  const archive = gunzipSync(sample.bytes);
  const marker = Buffer.from(skillText, "utf8");
  const offset = archive.indexOf(marker);
  expect(offset).toBeGreaterThan(0);
  const modifiedArchive = Buffer.from(archive);
  modifiedArchive[offset + marker.length - 2] ^= 0x20;
  expect(() => readWorkflowBundle(gzipSync(modifiedArchive))).toThrow(
    /SKILL\.md/u,
  );
  await expectUntouched();

  const modifiedFile = structuredClone(sample.bundle);
  const skill = modifiedFile.snapshot.files.find(
    (file) => file.path === "SKILL.md",
  )!;
  skill.content = Buffer.from(
    "---\nname: bundle-workflow\ndescription: Changed example.\n---\n\n# Changed\n",
    "utf8",
  ).toString("base64");
  await expect(
    previewBundleInstall({ target, bundle: modifiedFile }),
  ).rejects.toThrow(/SKILL\.md/u);
  await expectUntouched();

  const extraFile = structuredClone(sample.bundle);
  extraFile.snapshot.files.push({
    path: "extra.txt",
    content: Buffer.from("extra\n").toString("base64"),
  });
  extraFile.snapshot.inventory.push({
    path: "extra.txt",
    bytes: 6,
    sha256: createHash("sha256").update("extra\n").digest("hex"),
    owner: "auto",
  });
  await expect(
    previewBundleInstall({ target, bundle: extraFile }),
  ).rejects.toThrow(/extra\.txt/u);
  await expectUntouched();

  const renamed = structuredClone(sample.bundle);
  renamed.manifest.workflow.name = "other-workflow";
  renamed.bundleHash = canonicalHash(renamed.manifest);
  await expect(
    previewBundleInstall({ target, bundle: renamed }),
  ).rejects.toThrow(/workflow\.name/u);
  await expectUntouched();

  const repackaged = structuredClone(sample.bundle);
  repackaged.manifest.packageHash = "0".repeat(64);
  repackaged.bundleHash = canonicalHash(repackaged.manifest);
  await expect(
    previewBundleInstall({ target, bundle: repackaged }),
  ).rejects.toThrow(/packageHash/u);
  await expectUntouched();
});

it("writes an MCP entry for a bundle install only when a deployment URL is supplied", async () => {
  const fetchStub = stubNetwork();
  const sample = await fixture();
  const target = targetFor("claude", "project", sample);
  const deployment = "https://badger.example/team";
  const existing =
    '{\n  "mcpServers": { "personal": { "command": "personal-mcp" } },\n  "editorSetting": true\n}\n';
  const configPath = path.join(sample.projectRoot, ".mcp.json");
  await fs.writeFile(configPath, existing);

  const plan = await previewBundleInstall({
    target,
    bundle: sample.bundle,
    deploymentUrl: deployment,
  });
  expect(plan.preview.configuration).toContain(JSON.stringify(deployment));
  expect(
    plan.preview.operations.some(
      (operation) =>
        operation.action === "write" && operation.path === configPath,
    ),
  ).toBe(true);
  await commit(plan);
  const configured = JSON.parse(await fs.readFile(configPath, "utf8")) as {
    mcpServers: Record<string, unknown>;
    editorSetting: boolean;
  };
  expect(configured.editorSetting).toBe(true);
  expect(configured.mcpServers.personal).toEqual({ command: "personal-mcp" });
  expect(configured.mcpServers.badger).toMatchObject({
    command: "badger-mcp",
    env: { BADGER_URL: deployment },
  });
  const uninstall = await previewUninstall({
    target,
    workflowId: workflowName,
  });
  await commit(uninstall);
  expect(JSON.parse(await fs.readFile(configPath, "utf8"))).toEqual({
    mcpServers: { personal: { command: "personal-mcp" } },
    editorSetting: true,
  });
  expect(fetchStub).not.toHaveBeenCalled();

  const fresh = await fixture();
  const freshTarget = targetFor("claude", "project", fresh);
  const freshConfig = path.join(fresh.projectRoot, ".mcp.json");
  const freshPlan = await previewBundleInstall({
    target: freshTarget,
    bundle: fresh.bundle,
    deploymentUrl: deployment,
  });
  await commit(freshPlan);
  expect(JSON.parse(await fs.readFile(freshConfig, "utf8"))).toMatchObject({
    mcpServers: { badger: { env: { BADGER_URL: deployment } } },
  });
  await commit(
    await previewUninstall({ target: freshTarget, workflowId: workflowName }),
  );
  await expect(fs.stat(freshConfig)).rejects.toMatchObject({ code: "ENOENT" });

  const generic = await fixture();
  const genericTarget = targetFor("generic", "project", generic);
  const mcpJson = path.join(generic.projectRoot, ".mcp.json");
  const genericPlan = await previewBundleInstall({
    target: genericTarget,
    bundle: generic.bundle,
    deploymentUrl: deployment,
  });
  expect(genericPlan.preview.configuration).toContain(
    JSON.stringify(deployment),
  );
  await commit(genericPlan);
  const genericConfig = JSON.parse(await fs.readFile(mcpJson, "utf8")) as {
    mcpServers: Record<string, unknown>;
  };
  expect(genericConfig.mcpServers.badger).toMatchObject({
    env: { BADGER_URL: deployment },
  });
  await commit(
    await previewUninstall({
      target: genericTarget,
      workflowId: workflowName,
    }),
  );
  await expect(fs.stat(mcpJson)).rejects.toMatchObject({ code: "ENOENT" });
  expect(fetchStub).not.toHaveBeenCalled();
  expect(resolveHost("claude").id).toBe("claude");
});

it("keeps a bundle install skills-only when the deployment URL is absent", async () => {
  const fetchStub = stubNetwork();
  const sample = await fixture();
  const target = targetFor("codex", "project", sample);
  const configPath = path.join(sample.projectRoot, ".codex", "config.toml");
  const plan = await previewBundleInstall({
    target,
    bundle: sample.bundle,
  });
  expect(plan.preview).toMatchObject({ source: "bundle", configuration: "" });
  expect(
    plan.preview.operations.some((operation) =>
      operation.path.startsWith(path.join(sample.projectRoot, ".codex")),
    ),
  ).toBe(false);
  await commit(plan);
  await expect(fs.stat(configPath)).rejects.toMatchObject({ code: "ENOENT" });
  await commit(await previewUninstall({ target, workflowId: workflowName }));
  await expect(fs.stat(configPath)).rejects.toMatchObject({ code: "ENOENT" });
  expect(fetchStub).not.toHaveBeenCalled();
});
