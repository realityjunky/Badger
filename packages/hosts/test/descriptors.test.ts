import { afterEach, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import { readFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createPackageSnapshot, hashDirectory } from "@realityjunky/badger";
import { operationHosts } from "@realityjunky/badger/operations";
import { parse as parseToml } from "smol-toml";
import {
  commitHostPlan,
  hosts,
  listHosts,
  previewInstall,
  previewUninstall,
  registerHost,
  resolveHost,
  type HostDescriptor,
  type HostPlan,
  type HostTarget,
} from "../src/index.js";

const folders: string[] = [];
afterEach(async () => {
  for (const folder of folders.splice(0))
    await fs.rm(folder, { recursive: true, force: true });
});

async function fixture() {
  const root = await fs.mkdtemp(path.join(os.tmpdir(), "badger-hosts-desc-"));
  folders.push(root);
  const projectRoot = path.join(root, "project");
  const homeRoot = path.join(root, "home");
  const published = path.join(root, "published");
  await Promise.all([projectRoot, homeRoot, published].map((p) => fs.mkdir(p)));
  const text =
    "---\nname: example\ndescription: A published example.\n---\n\n# Example\n";
  await fs.writeFile(path.join(published, "SKILL.md"), text);
  const snapshot = await createPackageSnapshot(published, [
    {
      path: "SKILL.md",
      bytes: Buffer.byteLength(text),
      sha256: createHash("sha256").update(text).digest("hex"),
      owner: "auto",
    },
  ]);
  return {
    projectRoot,
    homeRoot,
    snapshot,
    publication: {
      workflowId: "workflow-1",
      publicationId: "publication-1",
      packageHash: snapshot.packageHash,
    },
  };
}

const commit = (plan: HostPlan) =>
  commitHostPlan(plan, { confirmed: true, digest: plan.preview.digest });

it("registers one descriptor set whose ids equal the shared operation host list", () => {
  expect(hosts.map((host) => host.id)).toEqual([...operationHosts]);
  expect(listHosts().map((host) => host.id)).toEqual([...operationHosts]);
  expect(resolveHost("generic").displayName).toBe("Generic Agent Skills");
  expect(() => resolveHost("missing-host")).toThrow(/supported Agent host/u);
});

it.each([
  ["claude", "project", ".claude/skills", ".mcp.json"],
  ["claude", "user", ".claude/skills", ".claude.json"],
  ["codex", "project", ".agents/skills", ".codex/config.toml"],
  ["codex", "user", ".agents/skills", ".codex/config.toml"],
  ["workbuddy", "project", ".codebuddy/skills", ".mcp.json"],
  ["workbuddy", "user", ".codebuddy/skills", ".codebuddy/.mcp.json"],
  ["antigravity", "project", ".agents/skills", ".agents/mcp_config.json"],
  [
    "antigravity",
    "user",
    ".gemini/config/skills",
    ".gemini/config/mcp_config.json",
  ],
  ["generic", "project", ".generic/skills", ".generic/mcp.json"],
  ["generic", "user", ".generic/skills", ".generic/mcp.json"],
] as const)(
  "installs and uninstalls %s at %s scope from its descriptor",
  async (host, scope, skills, configuration) => {
    const f = await fixture();
    const descriptor = resolveHost(host);
    expect(descriptor).toBeDefined();
    const target = {
      host,
      scope,
      projectRoot: f.projectRoot,
      homeRoot: f.homeRoot,
      ...(host === "generic"
        ? { skillsDir: skills, mcpJson: configuration }
        : {}),
    };
    const root = scope === "project" ? f.projectRoot : f.homeRoot;
    const otherRoot = scope === "project" ? f.homeRoot : f.projectRoot;
    const configFile = path.join(root, configuration);
    const plan = await previewInstall({
      target,
      publication: f.publication,
      snapshot: f.snapshot,
      deploymentUrl: "https://badger.example/team",
    });
    expect(plan.preview.packageDirectory).toBe(
      path.join(root, skills, "badger-workflow-1"),
    );
    await commit(plan);
    expect(await hashDirectory(plan.preview.packageDirectory)).toBe(
      f.snapshot.packageHash,
    );
    const content = await fs.readFile(configFile, "utf8");
    const doc =
      descriptor.mcp!.format === "toml"
        ? parseToml(content)
        : JSON.parse(content);
    const container =
      descriptor.mcp!.format === "toml"
        ? (doc as Record<string, any>).mcp_servers
        : (doc as Record<string, any>).mcpServers;
    expect(container.badger).toBeDefined();
    expect(await fs.readdir(otherRoot)).toEqual([]);
    const uninstall = await previewUninstall({
      target,
      workflowId: f.publication.workflowId,
    });
    await commit(uninstall);
    await expect(fs.stat(plan.preview.packageDirectory)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(fs.stat(configFile)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      fs.stat(path.join(root, ".badger", "hosts", `${host}.json`)),
    ).rejects.toMatchObject({ code: "ENOENT" });
  },
);

it("generic installs skills without an MCP file unless --mcp-json is selected", async () => {
  const f = await fixture();
  const target: HostTarget = {
    host: "generic",
    scope: "project",
    projectRoot: f.projectRoot,
    homeRoot: f.homeRoot,
    skillsDir: "custom/skills",
  };
  await expect(
    previewInstall({
      target: { ...target, skillsDir: undefined },
      publication: f.publication,
      snapshot: f.snapshot,
      deploymentUrl: "https://badger.example/team",
    }),
  ).rejects.toThrow(/skills-dir/u);
  const plan = await previewInstall({
    target,
    publication: f.publication,
    snapshot: f.snapshot,
    deploymentUrl: "https://badger.example/team",
  });
  expect(plan.preview.configuration).toBe("");
  await commit(plan);
  expect(await hashDirectory(plan.preview.packageDirectory)).toBe(
    f.snapshot.packageHash,
  );
  expect(plan.preview.packageDirectory).toBe(
    path.join(f.projectRoot, "custom/skills/badger-workflow-1"),
  );
  await expect(
    fs.stat(path.join(f.projectRoot, ".mcp.json")),
  ).rejects.toMatchObject({ code: "ENOENT" });
  const registry = JSON.parse(
    await fs.readFile(
      path.join(f.projectRoot, ".badger", "hosts", "generic.json"),
      "utf8",
    ),
  );
  expect(registry.configuration).toBeNull();
  const skillsRoot = path.join(f.projectRoot, "custom");
  const ownershipRoot = path.join(f.projectRoot, ".badger");
  expect(
    plan.preview.operations.every(
      (operation) =>
        operation.path.startsWith(skillsRoot + path.sep) ||
        operation.path === skillsRoot ||
        operation.path === ownershipRoot ||
        operation.path.startsWith(ownershipRoot + path.sep),
    ),
  ).toBe(true);
  const uninstall = await previewUninstall({
    target,
    workflowId: f.publication.workflowId,
  });
  expect(uninstall.preview.configuration).toBe("");
  await commit(uninstall);
  await expect(fs.stat(plan.preview.packageDirectory)).rejects.toMatchObject({
    code: "ENOENT",
  });
  await expect(
    fs.stat(path.join(f.projectRoot, ".badger", "hosts", "generic.json")),
  ).rejects.toMatchObject({ code: "ENOENT" });
});

it("generic adds and removes only its own entry in a selected --mcp-json file", async () => {
  const f = await fixture();
  const target: HostTarget = {
    host: "generic",
    scope: "project",
    projectRoot: f.projectRoot,
    homeRoot: f.homeRoot,
    skillsDir: "skills",
    mcpJson: ".custom/mcp.json",
  };
  const file = path.join(f.projectRoot, ".custom/mcp.json");
  await fs.mkdir(path.dirname(file));
  const unrelated =
    '{"theme":"dark","mcpServers":{"other":{"command":"other"}}}\n';
  await fs.writeFile(file, unrelated);
  await commit(
    await previewInstall({
      target,
      publication: f.publication,
      snapshot: f.snapshot,
      deploymentUrl: "https://badger.example/team",
    }),
  );
  const installed = JSON.parse(await fs.readFile(file, "utf8"));
  expect(installed).toMatchObject({
    theme: "dark",
    mcpServers: {
      other: { command: "other" },
      badger: {
        type: "stdio",
        command: "badger-mcp",
        env: {
          BADGER_URL: "https://badger.example/team",
          BADGER_MCP_PROFILE: "operator",
          BADGER_OPERATOR_TOKEN: "",
        },
      },
    },
  });
  expect(installed.mcpServers.badger.env).not.toHaveProperty("BADGER_TOKEN");
  await commit(
    await previewUninstall({
      target,
      workflowId: f.publication.workflowId,
    }),
  );
  expect(JSON.parse(await fs.readFile(file, "utf8"))).toEqual(
    JSON.parse(unrelated),
  );
  await expect(
    fs.stat(path.join(f.projectRoot, "skills/badger-workflow-1")),
  ).rejects.toMatchObject({ code: "ENOENT" });
  await fs.writeFile(file, '{"mcpServers":{"badger":{"command":"personal"}}}');
  await expect(
    previewInstall({
      target,
      publication: { ...f.publication, workflowId: "workflow-2" },
      snapshot: f.snapshot,
      deploymentUrl: "https://badger.example/team",
    }),
  ).rejects.toThrow(/unowned/u);
  expect(await fs.readFile(file, "utf8")).toContain("personal");
  await fs.writeFile(file, "{invalid");
  await expect(
    previewInstall({
      target,
      publication: { ...f.publication, workflowId: "workflow-2" },
      snapshot: f.snapshot,
      deploymentUrl: "https://badger.example/team",
    }),
  ).rejects.toThrow(/invalid or cannot be edited safely/u);
  expect(await fs.readFile(file, "utf8")).toBe("{invalid");
});

it("registers a test-only descriptor and installs and uninstalls it unchanged", async () => {
  const f = await fixture();
  const descriptor: HostDescriptor = {
    id: "fixture-host",
    displayName: "Fixture Host",
    scopes: ["project", "user"],
    skillsDirectory: (scope) =>
      scope === "project" ? ".fixture/skills" : ".fixture-user/skills",
    mcp: {
      configurationPath: (scope) =>
        scope === "project" ? ".fixture/mcp.json" : ".fixture-user/mcp.json",
      format: "json",
      entry: (options) => {
        const value = {
          command: options.command ?? "fixture-mcp",
          args: [...(options.args ?? [])],
          env: { BADGER_URL: options.deploymentUrl },
        };
        return {
          value,
          render: () =>
            JSON.stringify({ mcpServers: { badger: value } }, null, 2) + "\n",
        };
      },
    },
    tokenForwarding: "none",
  };
  const unregister = registerHost(descriptor);
  try {
    const target: HostTarget = {
      host: descriptor.id,
      scope: "project",
      projectRoot: f.projectRoot,
      homeRoot: f.homeRoot,
    };
    const plan = await previewInstall({
      target,
      publication: f.publication,
      snapshot: f.snapshot,
      deploymentUrl: "https://badger.example/team",
    });
    await commit(plan);
    expect(plan.preview.packageDirectory).toBe(
      path.join(f.projectRoot, ".fixture/skills/badger-workflow-1"),
    );
    expect(
      JSON.parse(
        await fs.readFile(
          path.join(f.projectRoot, ".fixture/mcp.json"),
          "utf8",
        ),
      ),
    ).toMatchObject({
      mcpServers: {
        badger: {
          command: "fixture-mcp",
          env: { BADGER_URL: "https://badger.example/team" },
        },
      },
    });
    await commit(
      await previewUninstall({
        target,
        workflowId: f.publication.workflowId,
      }),
    );
    await expect(fs.stat(plan.preview.packageDirectory)).rejects.toMatchObject({
      code: "ENOENT",
    });
    await expect(
      fs.stat(path.join(f.projectRoot, ".fixture/mcp.json")),
    ).rejects.toMatchObject({ code: "ENOENT" });
  } finally {
    unregister();
  }
  expect(listHosts().some((host) => host.id === descriptor.id)).toBe(false);
});

it("keeps host ids and switches inside descriptor modules", () => {
  for (const file of [
    "configuration.ts",
    "index.ts",
    "cli.ts",
    "agent-install.ts",
    "operator-credential.ts",
  ]) {
    const source = readFileSync(
      new URL(`../src/${file}`, import.meta.url),
      "utf8",
    );
    expect(source, file).not.toMatch(/switch\s*\(\s*host/u);
    expect(source, file).not.toMatch(/\bhost\s*===\s*["']/u);
    expect(source, file).not.toMatch(
      /["'](?:claude|codex|workbuddy|antigravity)["']/u,
    );
  }
});
