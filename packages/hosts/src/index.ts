import { createHash } from "node:crypto";
import { hostConfirmationSchema } from "@realityjunky/badger/operations";
import { constants, promises as fs } from "node:fs";
import path from "node:path";
import {
  applyEdits,
  modify,
  parseTree,
  type Node as JsonNode,
} from "jsonc-parser";
import { parse as parseToml } from "smol-toml";
import {
  atomicWriteContainedBytes,
  removeContainedFile,
  canonicalHash,
  createPackageSnapshot,
  verifyPackageSnapshot,
  publishedRuntimePin,
  assertWorkflowRuntimeStart,
  verifyWorkflowBundle,
  type WorkflowRuntimePin,
  type PackageSnapshot,
  type WorkflowBundle,
} from "@realityjunky/badger";
import {
  deploymentUrl,
  type AgentHost,
  type InstallScope,
  type McpConfiguration,
} from "./configuration.js";
import { hosts, resolveHost } from "./hosts/index.js";
import type { HostRoots, McpEntryOptions } from "./hosts/types.js";
export * from "./configuration.js";
export { readOperatorToken } from "./operator-credential.js";
export { saveHostPlan, readHostPlan, removeHostPlan } from "./plans.js";
export { runTrial } from "./trial.js";
export type { TrialRunOptions, TrialRunResult } from "./trial.js";
export {
  downloadPublishedPackage,
  verifyPublishedPackage,
  publishedPackagePath,
  type PublishedPackageRead,
} from "./publication.js";

export interface HostTarget {
  host: AgentHost;
  scope: InstallScope;
  projectRoot: string;
  homeRoot: string;
  /** Generic host: skills directory resolved against the selected root. */
  skillsDir?: string;
  /** Generic host: JSON MCP configuration file resolved against the selected root. */
  mcpJson?: string;
}
export interface PublishedIdentity {
  workflowId: string;
  publicationId: string;
  packageHash: string;
}
export interface InstallInput extends McpConfiguration {
  target: HostTarget;
  publication: PublishedIdentity;
  snapshot: PackageSnapshot;
}
/**
 * Install a verified workflow bundle without a deployment. Supply
 * `deploymentUrl` (and the host MCP options) only to write a Badger MCP
 * entry; otherwise the install is skills only.
 */
export interface BundleInstallInput extends Partial<McpConfiguration> {
  target: HostTarget;
  bundle: WorkflowBundle;
}
export interface UninstallInput {
  target: HostTarget;
  workflowId: string;
}
export interface HostOperation {
  action: "write" | "delete" | "mkdir" | "rmdir";
  path: string;
  expectedHash: string | null;
  contentHash: string | null;
  bytes: number;
}
export interface HostPreview {
  action: "install" | "uninstall";
  target: HostTarget;
  rootIdentity: { device: number; inode: number; birthtime: number };
  publication: PublishedIdentity;
  packageDirectory: string;
  configuration: string;
  runtimeCompatibility?: WorkflowRuntimePin | null;
  reusesExistingMcp?: true;
  source?: "bundle";
  bundleHash?: string;
  operations: HostOperation[];
  digest: string;
}
export type HostPlanInput =
  | ({ action: "install" } & InstallInput)
  | ({ action: "install" } & BundleInstallInput)
  | ({ action: "uninstall" } & UninstallInput);
export type HostPlan = {
  format: "badger-host-plan-v1";
  input: HostPlanInput;
  preview: HostPreview;
};
interface InstalledPackage extends PublishedIdentity {
  runtimeCompatibility?: WorkflowRuntimePin;
  inventory: PackageSnapshot["inventory"];
  source?: "bundle";
  bundleHash?: string;
}
interface ManagedConfiguration {
  entry: Record<string, unknown>;
  addition?: string;
  fileCreated: boolean;
  parentCreated: boolean;
}
interface Registry {
  format: "badger-host-registry-v1";
  host: AgentHost;
  scope: InstallScope;
  configuration: ManagedConfiguration | { deploymentUrl: string } | null;
  packages: Record<string, InstalledPackage>;
}
interface Change {
  operation: HostOperation;
  before: Buffer | null;
  after: Buffer | null;
}
const sha = (bytes: Uint8Array) =>
  createHash("sha256").update(bytes).digest("hex");
const json = (value: unknown) =>
  Buffer.from(JSON.stringify(value, null, 2) + "\n");
function identifier(value: string) {
  if (typeof value !== "string" || !/^[A-Za-z0-9_-]{1,200}$/u.test(value))
    throw new Error("Invalid published package identity");
  return value;
}
const missing = (error: unknown) =>
  (error as NodeJS.ErrnoException).code === "ENOENT";

/** No target or ancestor may redirect the adapter into another directory. */
async function inspect(root: string, target: string) {
  if (target !== root && !target.startsWith(root + path.sep))
    throw new Error("Host path escapes its selected root");
  let current = path.parse(target).root;
  for (const component of target
    .slice(current.length)
    .split(path.sep)
    .filter(Boolean)) {
    current = path.join(current, component);
    try {
      const stat = await fs.lstat(current);
      if (stat.isSymbolicLink())
        throw new Error("Host paths must not contain symbolic links");
      if (current !== target && !stat.isDirectory())
        throw new Error("Host path ancestor is not a directory");
    } catch (error) {
      if (missing(error)) return null;
      throw error;
    }
  }
  return fs.lstat(target);
}
async function read(root: string, target: string): Promise<Buffer | null> {
  const stat = await inspect(root, target);
  if (!stat) return null;
  if (!stat.isFile() || stat.nlink !== 1)
    throw new Error("Host target must be a regular file without hard links");
  const handle = await fs.open(
    target,
    constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0),
  );
  try {
    const opened = await handle.stat();
    if (opened.dev !== stat.dev || opened.ino !== stat.ino || !opened.isFile())
      throw new Error("Host file changed while reading");
    return await handle.readFile();
  } finally {
    await handle.close();
  }
}
function hostRoots(target: HostTarget): HostRoots {
  return {
    projectRoot: target.projectRoot,
    homeRoot: target.homeRoot,
    ...(target.skillsDir !== undefined ? { skillsDir: target.skillsDir } : {}),
    ...(target.mcpJson !== undefined ? { mcpJson: target.mcpJson } : {}),
  };
}
function hostContext(target: HostTarget) {
  const descriptor = resolveHost(target.host);
  if (!descriptor.scopes.includes(target.scope))
    throw new Error("Select project or user scope");
  if (!path.isAbsolute(target.projectRoot) || !path.isAbsolute(target.homeRoot))
    throw new Error("Use explicit absolute project and home roots");
  const root = path.resolve(
    target.scope === "project" ? target.projectRoot : target.homeRoot,
  );
  const roots = hostRoots(target);
  const skills = descriptor.skillsDirectory(target.scope, roots);
  const mcp = descriptor.mcp;
  const mcpPath = mcp?.configurationPath(target.scope, roots);
  return { descriptor, root, roots, skills, mcp, mcpPath };
}
function rootFor(target: HostTarget): string {
  return hostContext(target).root;
}
function jsonObject(text: string): Record<string, any> {
  const errors: { error: number; offset: number; length: number }[] = [];
  const tree = parseTree(text, errors, {
    disallowComments: true,
    allowTrailingComma: false,
  });
  if (!tree || tree.type !== "object" || errors.length)
    throw new Error("Host configuration must be a JSON object");
  function unique(node: JsonNode) {
    if (node.type === "object") {
      const names = new Set<string>();
      for (const property of node.children ?? []) {
        const name = property.children![0].value as string;
        if (names.has(name))
          throw new Error("Duplicate JSON configuration keys are unsafe");
        names.add(name);
      }
    }
    for (const child of node.children ?? []) unique(child);
  }
  unique(tree);
  return JSON.parse(text) as Record<string, any>;
}
function editJson(text: string, keys: string[], value: unknown) {
  return applyEdits(
    text,
    modify(text, keys, value, {
      formattingOptions: { insertSpaces: true, tabSize: 2 },
    }),
  );
}
function configValue(
  format: "json" | "toml",
  text: string,
): { entry: unknown; parent: unknown } {
  let doc: ReturnType<typeof parseToml> | Record<string, any>;
  try {
    doc = format === "toml" ? parseToml(text) : jsonObject(text);
  } catch {
    throw new Error(
      "Host configuration is invalid or cannot be edited safely; repair its JSON/TOML before previewing",
    );
  }
  const parent = doc[format === "toml" ? "mcp_servers" : "mcpServers"];
  if (
    parent !== undefined &&
    (parent === null || typeof parent !== "object" || Array.isArray(parent))
  )
    throw new Error("Host MCP configuration must be an object");
  return {
    entry: (parent as Record<string, unknown> | undefined)?.badger,
    parent,
  };
}
function matches(a: unknown, b: unknown) {
  return canonicalHash(a ?? null) === canonicalHash(b ?? null);
}
function storedEntryOptions(entry: unknown): McpEntryOptions {
  const value = entry as
    | {
        command?: string;
        args?: string[];
        env?: Record<string, unknown>;
      }
    | undefined;
  const env = value?.env ?? {};
  return {
    deploymentUrl: env["BADGER_URL"] as string,
    command: value?.command,
    args: value?.args,
    profile: env["BADGER_MCP_PROFILE"] as string | undefined,
    tokenSource:
      env["BADGER_TOKEN_SOURCE"] === "keyring" ? "keyring" : "environment",
  };
}
function canReuseMcp(entry: unknown, url: string): boolean {
  const mcp = entry as
    | (Partial<Record<string, any>> & {
        enabled?: boolean;
        url?: unknown;
      })
    | undefined;
  if (
    typeof mcp?.command !== "string" ||
    !mcp.command.trim() ||
    mcp.enabled === false ||
    mcp.url !== undefined ||
    (mcp.type !== undefined && mcp.type !== "stdio") ||
    typeof mcp.env?.BADGER_URL !== "string"
  )
    return false;
  try {
    return deploymentUrl(mcp.env.BADGER_URL) === url;
  } catch {
    return false;
  }
}
/** Remove the managed TOML block without joining the lines around it. */
function withoutBlock(text: string, block: string) {
  const start = text.indexOf(block);
  const before = text.slice(0, start);
  const after = text.slice(start + block.length);
  return before && after && !before.endsWith("\n")
    ? `${before}\n${after}`
    : before + after;
}

function bundleMcpConfiguration(
  input: BundleInstallInput,
): McpConfiguration | undefined {
  if (input.deploymentUrl === undefined) return undefined;
  return {
    deploymentUrl: deploymentUrl(input.deploymentUrl),
    ...(input.command !== undefined ? { command: input.command } : {}),
    ...(input.args !== undefined ? { args: input.args } : {}),
    ...(input.profile !== undefined ? { profile: input.profile } : {}),
    ...(input.platform !== undefined ? { platform: input.platform } : {}),
    ...(input.mcpCliPath !== undefined ? { mcpCliPath: input.mcpCliPath } : {}),
    ...(input.tokenSource !== undefined
      ? { tokenSource: input.tokenSource }
      : {}),
  };
}

async function compile(
  input: HostPlanInput,
): Promise<{ plan: HostPlan; changes: Change[]; root: string }> {
  // Verify the complete bundle before reading any destination.
  if (input.action === "install" && "bundle" in input)
    verifyWorkflowBundle(input.bundle);
  const mcpConfiguration =
    input.action === "install"
      ? "bundle" in input
        ? bundleMcpConfiguration(input)
        : input
      : undefined;
  const wantsMcp = mcpConfiguration !== undefined;
  const target = input.target;
  const { root, roots, skills, mcp, mcpPath } = hostContext(target);
  const rootStat = await inspect(root, root);
  if (!rootStat?.isDirectory())
    throw new Error("The selected host root must already exist");
  const registryFor = (host: AgentHost) =>
    path.join(root, ".badger", "hosts", `${host}.json`);
  const registryFile = registryFor(target.host);
  async function loadRegistry(host: AgentHost): Promise<Registry | null> {
    const bytes = await read(root, registryFor(host));
    if (!bytes) return null;
    const record = JSON.parse(bytes.toString("utf8")) as Registry | null;
    if (
      record?.format !== "badger-host-registry-v1" ||
      record.host !== host ||
      record.scope !== target.scope ||
      (record.configuration !== null &&
        (typeof record.configuration !== "object" ||
          Array.isArray(record.configuration) ||
          ("entry" in record.configuration
            ? !record.configuration.entry
            : typeof record.configuration.deploymentUrl !== "string"))) ||
      !record.packages ||
      typeof record.packages !== "object" ||
      Array.isArray(record.packages)
    )
      throw new Error("Unrecognized host ownership record");
    for (const entry of Object.values(record.packages))
      if (
        !entry ||
        typeof entry !== "object" ||
        Array.isArray(entry) ||
        (entry.source !== undefined &&
          (entry.source !== "bundle" ||
            typeof entry.bundleHash !== "string" ||
            !/^[a-f0-9]{64}$/u.test(entry.bundleHash)))
      )
        throw new Error("Unrecognized host ownership record");
    return record;
  }
  let registry = await loadRegistry(target.host);
  const recorded = registry?.configuration ?? undefined;
  const managed = recorded && "entry" in recorded ? recorded : undefined;
  let reused = recorded && "deploymentUrl" in recorded ? recorded : undefined;
  const workflowId = identifier(
    input.action === "install"
      ? "bundle" in input
        ? input.bundle.manifest.workflow.name
        : input.publication.workflowId
      : input.workflowId,
  );
  const packageDirectory = path.join(
    path.resolve(root, skills),
    `badger-${workflowId}`,
  );
  const configurationFile =
    mcp && mcpPath !== undefined ? path.resolve(root, mcpPath) : undefined;
  if (managed && !configurationFile)
    throw new Error(
      "Conflict: the installed Badger MCP configuration needs its configuration path; preview with the same --mcp-json option",
    );
  const touchesConfiguration =
    mcp !== undefined &&
    configurationFile !== undefined &&
    (managed !== undefined ||
      (input.action === "install" && mcpConfiguration !== undefined));
  const previousConfig = touchesConfiguration
    ? await read(root, configurationFile!)
    : null;
  const original =
    previousConfig?.toString("utf8") ?? (mcp?.format === "toml" ? "" : "{}\n");
  const current =
    touchesConfiguration && mcp && configurationFile
      ? configValue(mcp.format, original)
      : { entry: undefined, parent: undefined };
  if (managed) {
    if (!matches(current.entry, managed.entry))
      throw new Error(
        "Conflict: managed Badger MCP configuration was modified",
      );
  } else if (
    input.action === "install" &&
    mcpConfiguration !== undefined &&
    configurationFile &&
    mcp
  ) {
    // Hosts that share a configuration file, such as Claude Code and WorkBuddy
    // project `.mcp.json`, own the Badger entry one at a time.
    for (const other of hosts) {
      if (
        other.id === target.host ||
        !other.scopes.includes(target.scope) ||
        !other.mcp
      )
        continue;
      const otherPath = other.mcp.configurationPath(target.scope, roots);
      if (
        otherPath === undefined ||
        path.resolve(root, otherPath) !== configurationFile
      )
        continue;
      const otherRecord = await loadRegistry(other.id);
      if (otherRecord?.configuration && "entry" in otherRecord.configuration)
        throw new Error(
          `Conflict: ${other.displayName} manages the Badger MCP entry in ${mcpPath}; uninstall its Badger workflows there first or use user scope`,
        );
    }
    if (reused && reused.deploymentUrl !== mcpConfiguration.deploymentUrl)
      throw new Error(
        "Conflict: the installed workflows reuse Badger MCP for a different deployment",
      );
    if (
      current.entry !== undefined &&
      !canReuseMcp(current.entry, mcpConfiguration.deploymentUrl)
    )
      throw new Error(
        "Conflict: the existing Badger MCP entry is unowned; reuse requires an enabled local command and a matching BADGER_URL",
      );
    reused =
      current.entry === undefined
        ? undefined
        : { deploymentUrl: mcpConfiguration.deploymentUrl };
  }
  const installed = registry?.packages[workflowId];
  const existingDirectory = await inspect(root, packageDirectory);
  if (installed) {
    identifier(installed.workflowId);
    identifier(installed.publicationId);
    if (
      installed.workflowId !== workflowId ||
      !existingDirectory?.isDirectory()
    )
      throw new Error("Conflict: installed package is missing or unowned");
    try {
      const snapshot = await createPackageSnapshot(
        packageDirectory,
        installed.inventory,
      );
      if (snapshot.packageHash !== installed.packageHash)
        throw new Error("Modified package hash");
    } catch {
      throw new Error(
        "Conflict: installed package files were modified or are unowned",
      );
    }
  } else if (existingDirectory)
    throw new Error(
      "Conflict: the package destination already exists and is unowned",
    );
  if (input.action === "uninstall" && !installed)
    throw new Error("No owned Badger package is installed for this workflow");
  const changes: Change[] = [];
  async function file(file: string, after: Buffer | null) {
    const before = await read(root, file);
    if (
      (before === null && after === null) ||
      (before !== null && after !== null && before.equals(after))
    )
      return;
    changes.push({
      operation: {
        action: after ? "write" : "delete",
        path: file,
        expectedHash: before ? sha(before) : null,
        contentHash: after ? sha(after) : null,
        bytes: after?.length ?? 0,
      },
      before,
      after,
    });
  }
  let publication: PublishedIdentity;
  let runtimeCompatibility = installed?.runtimeCompatibility;
  let configuration = "";
  let nextConfig = original;
  let sourceFields: { source: "bundle"; bundleHash: string } | undefined;
  if (input.action === "install") {
    let snapshot: PackageSnapshot;
    if ("bundle" in input) {
      snapshot = input.bundle.snapshot;
      if (input.bundle.manifest.packageHash !== snapshot.packageHash)
        throw new Error("Bundle package identity does not match its bytes");
      if (!snapshot.files.some((f) => f.path === "SKILL.md"))
        throw new Error("A published Skill package must contain SKILL.md");
      publication = {
        workflowId,
        publicationId: `bundle-${input.bundle.bundleHash.slice(0, 16)}`,
        packageHash: snapshot.packageHash,
      };
      sourceFields = {
        source: "bundle",
        bundleHash: input.bundle.bundleHash,
      };
    } else {
      snapshot = input.snapshot;
      identifier(input.publication.publicationId);
      if (input.publication.packageHash !== snapshot.packageHash)
        throw new Error("Published package identity does not match its bytes");
      if (!snapshot.files.some((f) => f.path === "SKILL.md"))
        throw new Error("A published Skill package must contain SKILL.md");
      publication = { ...input.publication };
    }
    verifyPackageSnapshot(snapshot);
    runtimeCompatibility = publishedRuntimePin(snapshot);
    assertWorkflowRuntimeStart(runtimeCompatibility);
    let ownership: Registry["configuration"];
    if (!wantsMcp) ownership = registry?.configuration ?? null;
    else if (!configurationFile || !mcp) ownership = null;
    else if (reused) ownership = reused;
    else {
      const configurationOptions = {
        ...mcpConfiguration!,
        tokenSource: input.tokenSource ?? ("environment" as const),
      };
      const entry = mcp.entry(configurationOptions);
      configuration = entry.render();
      if (
        managed &&
        !matches(managed.entry, entry.value) &&
        Object.keys(registry!.packages).some((id) => id !== workflowId)
      )
        throw new Error(
          "Conflict: another package uses this Badger MCP configuration",
        );
      const owned = managed ?? {
        entry: entry.value,
        fileCreated: !previousConfig,
        parentCreated: current.parent === undefined,
      };
      if (mcp.format === "toml") {
        if (owned.addition) {
          if (!nextConfig.includes(owned.addition))
            throw new Error("Conflict: managed TOML block was modified");
          nextConfig = withoutBlock(nextConfig, owned.addition);
        }
        const addition =
          (nextConfig && !nextConfig.endsWith("\n")
            ? "\n\n"
            : nextConfig
              ? "\n"
              : "") + configuration;
        nextConfig += addition;
        owned.addition = addition;
      } else
        nextConfig = editJson(
          nextConfig,
          ["mcpServers", "badger"],
          entry.value,
        );
      if (!matches(configValue(mcp.format, nextConfig).entry, entry.value))
        throw new Error("Host configuration cannot be edited safely");
      owned.entry = entry.value;
      ownership = owned;
    }
    registry ??= {
      format: "badger-host-registry-v1",
      host: target.host,
      scope: target.scope,
      configuration: ownership,
      packages: {},
    };
    registry.configuration = ownership;
    registry.packages[workflowId] = {
      ...publication,
      ...(runtimeCompatibility ? { runtimeCompatibility } : {}),
      inventory: structuredClone(snapshot.inventory),
      ...(sourceFields ?? {}),
    };
    const incoming = new Set(snapshot.files.map((f) => f.path));
    for (const old of installed?.inventory ?? [])
      if (!incoming.has(old.path))
        await file(path.join(packageDirectory, old.path), null);
    for (const entry of snapshot.files)
      await file(
        path.join(packageDirectory, entry.path),
        Buffer.from(entry.content, "base64"),
      );
    if (wantsMcp && configurationFile && !reused)
      await file(configurationFile, Buffer.from(nextConfig));
    await file(registryFile, json(registry));
  } else {
    publication = {
      workflowId,
      publicationId: installed!.publicationId,
      packageHash: installed!.packageHash,
    };
    sourceFields =
      installed!.source === "bundle" && installed!.bundleHash
        ? { source: "bundle", bundleHash: installed!.bundleHash }
        : undefined;
    if (managed) {
      configuration = mcp!.entry(storedEntryOptions(managed.entry)).render();
    }
    for (const old of installed!.inventory)
      await file(path.join(packageDirectory, old.path), null);
    delete registry!.packages[workflowId];
    if (Object.keys(registry!.packages).length === 0) {
      if (managed) {
        if (mcp!.format === "toml") {
          if (!managed.addition || !nextConfig.includes(managed.addition))
            throw new Error("Conflict: managed TOML block was modified");
          nextConfig = withoutBlock(nextConfig, managed.addition);
          if (configValue("toml", nextConfig).entry !== undefined)
            throw new Error("Host configuration cannot be edited safely");
        } else {
          nextConfig = editJson(
            nextConfig,
            ["mcpServers", "badger"],
            undefined,
          );
          const remaining = jsonObject(nextConfig);
          if (
            managed.parentCreated &&
            Object.keys(remaining.mcpServers ?? {}).length === 0
          )
            nextConfig = editJson(nextConfig, ["mcpServers"], undefined);
        }
        const empty =
          mcp!.format === "toml"
            ? nextConfig.trim() === ""
            : Object.keys(jsonObject(nextConfig)).length === 0;
        await file(
          configurationFile!,
          managed.fileCreated && empty ? null : Buffer.from(nextConfig),
        );
      }
      await file(registryFile, null);
    } else await file(registryFile, json(registry));
  }
  const mkdirs = new Set<string>();
  for (const change of changes.filter((c) => c.after)) {
    let directory = path.dirname(change.operation.path);
    while (directory !== root) {
      const stat = await inspect(root, directory);
      if (stat) {
        if (!stat.isDirectory())
          throw new Error("Host path is not a directory");
        break;
      }
      mkdirs.add(directory);
      directory = path.dirname(directory);
    }
  }
  const directoryChanges: Change[] = [...mkdirs]
    .sort((a, b) => a.length - b.length)
    .map((directory) => ({
      operation: {
        action: "mkdir",
        path: directory,
        expectedHash: null,
        contentHash: null,
        bytes: 0,
      },
      before: null,
      after: null,
    }));
  if (input.action === "uninstall") {
    async function directories(directory: string) {
      for (const entry of await fs.readdir(directory, { withFileTypes: true }))
        if (entry.isDirectory())
          await directories(path.join(directory, entry.name));
      directoryChanges.push({
        operation: {
          action: "rmdir",
          path: directory,
          expectedHash: canonicalHash((await fs.readdir(directory)).sort()),
          contentHash: null,
          bytes: 0,
        },
        before: null,
        after: null,
      });
    }
    await directories(packageDirectory);
  }
  const all = [
    ...directoryChanges.filter((c) => c.operation.action === "mkdir"),
    ...changes,
    ...directoryChanges.filter((c) => c.operation.action === "rmdir"),
  ];
  const preview = {
    action: input.action,
    target: structuredClone(target),
    rootIdentity: {
      device: rootStat.dev,
      inode: rootStat.ino,
      birthtime: rootStat.birthtimeMs,
    },
    publication,
    packageDirectory,
    configuration,
    runtimeCompatibility: runtimeCompatibility ?? null,
    ...(reused ? { reusesExistingMcp: true as const } : {}),
    ...(sourceFields ?? {}),
    operations: all.map((c) => c.operation),
    digest: "",
  };
  preview.digest = canonicalHash({
    format: "badger-host-plan-v1",
    input,
    preview: { ...preview, digest: undefined },
  });
  return {
    plan: {
      format: "badger-host-plan-v1",
      input: structuredClone(input),
      preview,
    },
    changes: all,
    root,
  };
}
export async function previewInstall(input: InstallInput): Promise<HostPlan> {
  return (
    await compile({
      ...input,
      deploymentUrl: deploymentUrl(input.deploymentUrl),
      action: "install",
    })
  ).plan;
}
export async function previewBundleInstall(
  input: BundleInstallInput,
): Promise<HostPlan> {
  return (
    await compile({
      ...input,
      ...(input.deploymentUrl !== undefined
        ? { deploymentUrl: deploymentUrl(input.deploymentUrl) }
        : {}),
      action: "install",
    })
  ).plan;
}
export async function previewUninstall(
  input: UninstallInput,
): Promise<HostPlan> {
  return (await compile({ ...input, action: "uninstall" })).plan;
}

/** Re-read the entire reviewed target before the first persistent write. */
import { instrument } from "@realityjunky/badger/telemetry";
export const commitHostPlan = instrument("host", "commit", commitPlan);
async function commitPlan(
  plan: HostPlan,
  confirmation: { digest: string; confirmed: boolean },
): Promise<{
  packageDirectory: string;
  packageHash: string;
  action: "install" | "uninstall";
  reusesExistingMcp?: true;
}> {
  if (confirmation.confirmed !== true)
    throw new Error("Confirm the local host preview before committing");
  if (
    !hostConfirmationSchema.safeParse(confirmation).success ||
    plan.format !== "badger-host-plan-v1" ||
    confirmation.digest !== plan.preview.digest
  )
    throw new Error("Quote the exact host preview digest");
  const root = rootFor(plan.input.target);
  // One lock per selected root serializes every host's commits, including
  // Claude Code's and WorkBuddy's edits to a shared `.mcp.json`.
  const lock = path.join(root, ".badger-install.lock");
  await inspect(root, lock);
  let handle;
  try {
    handle = await fs.open(lock, "wx", 0o600);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    throw new Error(
      `Another local host installation is active (lock file ${lock}); retry after it finishes, or delete the lock file if no installation is running`,
    );
  }
  try {
    // Identify the holder for anyone who finds the lock after a crash.
    await handle.writeFile(
      JSON.stringify({
        pid: process.pid,
        startedAt: new Date().toISOString(),
      }) + "\n",
    );
    const current = await compile(plan.input);
    if (
      current.plan.preview.digest !== confirmation.digest ||
      !matches(current.plan.preview, plan.preview)
    )
      throw new Error("Conflict: the host preview is stale; preview again");
    for (const change of current.changes) {
      const op = change.operation;
      const existing = await inspect(root, op.path);
      if (op.action === "mkdir") {
        await fs.mkdir(op.path, { mode: 0o700 });
        continue;
      }
      if (op.action === "rmdir") {
        await fs.rmdir(op.path);
        continue;
      }
      async function unchanged() {
        const now = await read(root, op.path);
        if ((now ? sha(now) : null) !== op.expectedHash)
          throw new Error("Conflict: host file changed during commit");
      }
      if (change.after)
        await atomicWriteContainedBytes(op.path, change.after, {
          containedRoot: root,
          exclusive: change.before === null,
          // A replaced file, such as a private 0600 configuration, keeps its
          // permission bits; a new file gets the default mode.
          mode:
            change.before !== null && existing
              ? existing.mode & 0o777
              : undefined,
          beforeCommit: unchanged,
        });
      else {
        await unchanged();
        await removeContainedFile(op.path, {
          containedRoot: root,
          beforeRemove: unchanged,
        });
      }
    }
    if (plan.input.action === "install") {
      const installed = await createPackageSnapshot(
        plan.preview.packageDirectory,
        "bundle" in plan.input
          ? plan.input.bundle.snapshot.inventory
          : plan.input.snapshot.inventory,
      );
      if (installed.packageHash !== plan.preview.publication.packageHash)
        throw new Error("Installed package verification failed");
    }
    return {
      packageDirectory: plan.preview.packageDirectory,
      packageHash: plan.preview.publication.packageHash,
      action: plan.input.action,
      ...(plan.preview.reusesExistingMcp
        ? { reusesExistingMcp: true as const }
        : {}),
    };
  } finally {
    await handle.close();
    await fs.unlink(lock);
  }
}
