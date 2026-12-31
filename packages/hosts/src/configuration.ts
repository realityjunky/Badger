/** Browser-safe host configuration shared by the dashboard and local adapter. */
import {
  deploymentUrl,
  parseMcpProfiles,
  profileTokenField,
  shellArgument,
  shellCommand,
} from "./mcp-options.js";
import { resolveHost } from "./hosts/index.js";
import type { CommandShell } from "./mcp-options.js";
import type { HostDescriptor, HostRoots, InstallScope } from "./hosts/types.js";

export {
  deploymentUrl,
  parseMcpProfiles,
  profileTokenField,
  shellArgument,
  shellCommand,
};
export { hosts, listHosts, registerHost, resolveHost } from "./hosts/index.js";
export type {
  HostDescriptor,
  HostMcpEntry,
  HostRoots,
  InstallScope,
  McpEntryOptions,
} from "./hosts/types.js";
export type { CommandShell, McpProfile } from "./mcp-options.js";
export type AgentHost = HostDescriptor["id"];

export interface McpConfiguration {
  deploymentUrl: string;
  command?: string;
  args?: string[];
  profile?: string;
  platform?: "posix" | "win32";
  mcpCliPath?: string;
  tokenSource?: "keyring" | "environment";
}

function requireScope(descriptor: HostDescriptor, scope: InstallScope) {
  if (!descriptor.scopes.includes(scope))
    throw new Error("Select project or user scope");
}

function rootsFor(
  options: { skillsDir?: string; mcpJson?: string },
  fallback: Partial<HostRoots> = {},
): HostRoots {
  return {
    projectRoot: fallback.projectRoot ?? "",
    homeRoot: fallback.homeRoot ?? "",
    ...(options.skillsDir !== undefined
      ? { skillsDir: options.skillsDir }
      : {}),
    ...(options.mcpJson !== undefined ? { mcpJson: options.mcpJson } : {}),
  };
}

/** The explicit skills directory, a placeholder when the host requires one, or none. */
function skillsArgument(
  descriptor: HostDescriptor,
  scope: InstallScope,
  roots: HostRoots,
  explicit: string | undefined,
): string | undefined {
  if (explicit !== undefined) {
    descriptor.skillsDirectory(scope, { ...roots, skillsDir: explicit });
    return explicit;
  }
  try {
    descriptor.skillsDirectory(scope, roots);
    return undefined;
  } catch {
    return "<absolute skills directory>";
  }
}

export function renderMcpConfiguration(
  host: AgentHost,
  options: McpConfiguration,
): string {
  const descriptor = resolveHost(host);
  if (!descriptor.mcp)
    throw new Error("This Agent host writes no MCP configuration");
  return descriptor.mcp.entry(options).render();
}

export function localInstallPrompt(input: {
  deploymentUrl: string;
  workflowId: string;
  publicationId: string;
  packageHash: string;
  host: AgentHost;
  scope: InstallScope;
  shell: CommandShell;
  skillsDir?: string;
  mcpJson?: string;
}): string {
  const url = deploymentUrl(input.deploymentUrl);
  const descriptor = resolveHost(input.host);
  requireScope(descriptor, input.scope);
  if (
    ![input.workflowId, input.publicationId].every((id) =>
      /^[A-Za-z0-9_-]{1,200}$/u.test(id),
    ) ||
    !/^[a-f0-9]{64}$/u.test(input.packageHash)
  )
    throw new Error("Select a published workflow with a valid package hash");
  const roots = rootsFor(input, {
    projectRoot: "<project>",
    homeRoot: "<home>",
  });
  const skillsDir = skillsArgument(
    descriptor,
    input.scope,
    roots,
    input.skillsDir,
  );

  const args = [
    "node",
    "<absolute Badger hosts cli.js path>",
    "agent-install",
    "--url",
    url,
    "--workflow",
    input.workflowId,
    "--publication",
    input.publicationId,
    "--package-hash",
    input.packageHash,
    "--host",
    input.host,
    "--scope",
    input.scope,
    "--platform",
    input.shell === "powershell" ? "windows" : "posix",
    "--project",
    "<absolute path of the project open in this Agent>",
  ];
  if (skillsDir !== undefined) args.push("--skills-dir", skillsDir);
  if (input.mcpJson !== undefined) args.push("--mcp-json", input.mcpJson);
  const command = shellCommand(args, input.shell);

  return [
    "Install this exact published Badger workflow on this computer. I authorize the local installation with the selected Agent host and scope when I submit my Operator token in Badger's private form.",
    "Use the project open in this Agent as the project root. Check that your execution environment is on the selected platform and can open a browser on this computer.",
    "Prepare Node.js 22+ and npm if needed. Use the current Badger tools from https://github.com/realityjunky/Badger. Find an existing checkout with agent-install, or clone Badger into a durable per-user tools directory. Build its local tools with npm ci and npm run build -w packages/kernel -w packages/hosts -w packages/mcp if needed. Keep the tools there if Badger sets up the MCP.",
    "Resolve every placeholder to a literal absolute path. Use packages/hosts/dist/src/cli.js from the built Badger checkout. Run this command yourself, preserving the publication and its hash:",
    "",
    command,
    "",
    "Keep the installer running. Tell me to enter my Operator token in the private browser form it opens. If it cannot launch the browser, show me the local URL printed by the installer. Keep the token in that form, outside the conversation and command arguments.",
    "Wait for the installer to finish, verify the installed package hash, and report the installed location. Handle tool setup and installation using your local tools. If Badger reports a configuration conflict, show the conflict and preserve the existing files.",
  ].join("\n");
}

export function localInstallCommand(input: {
  deploymentUrl: string;
  workflowId: string;
  publicationId: string;
  packageHash: string;
  host: AgentHost;
  scope: InstallScope;
  shell?: CommandShell;
  mcpCliPath?: string;
  skillsDir?: string;
  mcpJson?: string;
}): string {
  const url = deploymentUrl(input.deploymentUrl);
  const descriptor = resolveHost(input.host);
  requireScope(descriptor, input.scope);
  const roots = rootsFor(input);
  const skillsDir = skillsArgument(
    descriptor,
    input.scope,
    roots,
    input.skillsDir,
  );
  const args = [
    "badger-hosts",
    "preview-install",
    "--url",
    url,
    "--workflow",
    input.workflowId,
    "--publication",
    input.publicationId,
    "--package-hash",
    input.packageHash,
    "--host",
    input.host,
    "--scope",
    input.scope,
  ];
  if (input.shell === "powershell") {
    if (!input.mcpCliPath?.trim())
      throw new Error("Set the installed Badger MCP cli.js path for Windows");
    args.push("--command", "node", "--arg", input.mcpCliPath);
  }
  if (skillsDir !== undefined) args.push("--skills-dir", skillsDir);
  if (input.mcpJson !== undefined) args.push("--mcp-json", input.mcpJson);
  return shellCommand(args, input.shell);
}
export function localUninstallCommand(input: {
  workflowId: string;
  host: AgentHost;
  scope: InstallScope;
  shell?: CommandShell;
  skillsDir?: string;
  mcpJson?: string;
}): string {
  const descriptor = resolveHost(input.host);
  requireScope(descriptor, input.scope);
  const roots = rootsFor(input);
  const skillsDir = skillsArgument(
    descriptor,
    input.scope,
    roots,
    input.skillsDir,
  );
  const args = [
    "badger-hosts",
    "preview-uninstall",
    "--workflow",
    input.workflowId,
    "--host",
    input.host,
    "--scope",
    input.scope,
  ];
  if (skillsDir !== undefined) args.push("--skills-dir", skillsDir);
  if (input.mcpJson !== undefined) args.push("--mcp-json", input.mcpJson);
  return shellCommand(args, input.shell);
}
