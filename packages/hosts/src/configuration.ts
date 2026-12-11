/** Browser-safe host configuration shared by the dashboard and local adapter. */
export type AgentHost = "claude" | "codex" | "workbuddy" | "antigravity";
export type InstallScope = "project" | "user";
export type McpProfile = "auto" | "engineer" | "expert" | "operator";
export type CommandShell = "posix" | "powershell";
export interface McpConfiguration {
  deploymentUrl: string;
  command?: string;
  args?: string[];
  profile?: string;
  platform?: "posix" | "win32";
  mcpCliPath?: string;
  tokenSource?: "keyring" | "environment";
}

export function parseMcpProfiles(value: string): McpProfile[] {
  const profiles = value.split(",").map((entry) => entry.trim());
  if (
    profiles.length === 0 ||
    profiles.some(
      (profile) =>
        !["auto", "engineer", "expert", "operator"].includes(profile),
    ) ||
    new Set(profiles).size !== profiles.length ||
    (profiles.includes("auto") && profiles.length !== 1)
  )
    throw new Error("Select one or more supported MCP profiles");
  return profiles as McpProfile[];
}

export function profileTokenField(profiles: readonly McpProfile[]) {
  return profiles.length === 1 && profiles[0] !== "auto"
    ? `BADGER_${profiles[0]!.toUpperCase()}_TOKEN`
    : "BADGER_MCP_TOKEN";
}

export function deploymentUrl(value: string): string {
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error("Set an absolute Badger deployment URL");
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol !== "https:" &&
      !(
        url.protocol === "http:" &&
        ["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)
      ))
  )
    throw new Error(
      "Use an HTTPS deployment URL or loopback HTTP without credentials, query, or fragment",
    );
  return url.href.replace(/\/+$/u, "");
}

export function mcpEntry(host: AgentHost, options: McpConfiguration) {
  if (!["claude", "codex", "workbuddy", "antigravity"].includes(host))
    throw new Error("Select a supported Agent host");
  const windows = options.platform === "win32";
  if (windows && !options.command && !options.mcpCliPath?.trim())
    throw new Error("Set the installed Badger MCP cli.js path for Windows");
  const command = options.command ?? (windows ? "node" : "badger-mcp");
  const args =
    options.args ?? (windows && options.mcpCliPath ? [options.mcpCliPath] : []);
  const profile = options.profile ?? "operator";
  const profiles = parseMcpProfiles(profile);
  if (!command.trim() || /[\u0000-\u001f\u007f]/u.test(command))
    throw new Error("Set an MCP executable without control characters");
  if (
    !Array.isArray(args) ||
    args.some(
      (arg) => typeof arg !== "string" || /[\u0000-\u001f\u007f]/u.test(arg),
    )
  )
    throw new Error("Set MCP arguments without control characters");
  const keyring = options.tokenSource === "keyring";
  if (keyring && profile !== "operator")
    throw new Error("The installed credential is for the Operator profile");
  return {
    ...(host === "codex" ? {} : { type: "stdio" }),
    command,
    args: [...args],
    ...(host === "codex" && options.tokenSource
      ? { env_vars: [keyring ? "DBUS_SESSION_BUS_ADDRESS" : "BADGER_TOKEN"] }
      : {}),
    env: {
      BADGER_URL: deploymentUrl(options.deploymentUrl),
      BADGER_MCP_PROFILE: profiles.join(","),
      ...(keyring
        ? { BADGER_TOKEN_SOURCE: "keyring" as const }
        : options.tokenSource === "environment"
          ? host === "codex"
            ? {}
            : { BADGER_TOKEN: "${BADGER_TOKEN}" }
          : { [profileTokenField(profiles)]: "" }),
    },
  };
}

export function renderMcpConfiguration(
  host: AgentHost,
  options: McpConfiguration,
): string {
  const entry = mcpEntry(host, options);
  if (host !== "codex")
    return JSON.stringify({ mcpServers: { badger: entry } }, null, 2) + "\n";
  const environment = Object.entries(entry.env)
    .map(([name, value]) => `${name} = ${JSON.stringify(value)}\n`)
    .join("");
  const forwarding = entry.env_vars
    ? `env_vars = ${JSON.stringify(entry.env_vars)}\n`
    : "";
  return `[mcp_servers.badger]\ncommand = ${JSON.stringify(entry.command)}\nargs = ${JSON.stringify(entry.args)}\n${forwarding}\n[mcp_servers.badger.env]\n${environment}`;
}

export function hostPaths(host: AgentHost, scope: InstallScope) {
  if (!["project", "user"].includes(scope))
    throw new Error("Select project or user scope");
  switch (host) {
    case "claude":
      return {
        skills: ".claude/skills",
        configuration: scope === "project" ? ".mcp.json" : ".claude.json",
      };
    case "codex":
      return { skills: ".agents/skills", configuration: ".codex/config.toml" };
    case "workbuddy":
      return {
        skills: ".codebuddy/skills",
        configuration:
          scope === "project" ? ".mcp.json" : ".codebuddy/.mcp.json",
      };
    case "antigravity":
      return {
        skills:
          scope === "project" ? ".agents/skills" : ".gemini/config/skills",
        configuration:
          scope === "project"
            ? ".agents/mcp_config.json"
            : ".gemini/config/mcp_config.json",
      };
    default:
      throw new Error("Select a supported Agent host");
  }
}

export function shellArgument(value: string): string {
  return `'${value.replaceAll("'", "'\\''")}'`;
}
export function shellCommand(
  args: readonly string[],
  shell: CommandShell = "posix",
): string {
  return shell === "powershell"
    ? `& ${args.map((arg) => `'${arg.replaceAll("'", "''")}'`).join(" ")}`
    : args.map(shellArgument).join(" ");
}

export function localInstallPrompt(input: {
  deploymentUrl: string;
  workflowId: string;
  publicationId: string;
  packageHash: string;
  host: AgentHost;
  scope: InstallScope;
  shell: CommandShell;
}): string {
  const url = deploymentUrl(input.deploymentUrl);
  hostPaths(input.host, input.scope);
  if (
    ![input.workflowId, input.publicationId].every((id) =>
      /^[A-Za-z0-9_-]{1,200}$/u.test(id),
    ) ||
    !/^[a-f0-9]{64}$/u.test(input.packageHash)
  )
    throw new Error("Select a published workflow with a valid package hash");

  const command = shellCommand(
    [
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
    ],
    input.shell,
  );

  return [
    "Install this exact published Badger workflow on this computer. I authorize the local installation with the selected Agent host and scope when I submit my Operator token in Badger's private form.",
    "Use the project open in this Agent as the project root. Check that your execution environment is on the selected platform and can open a browser on this computer.",
    "Prepare Node.js 22+ and npm if needed. Use the current Badger tools from https://github.com/realityjunky/Badger. Find an existing checkout with agent-install, or clone Badger into a durable per-user tools directory. Build its local tools with npm ci and npm run build -w packages/kernel -w packages/hosts -w packages/mcp if needed. Keep the tools there if Badger sets up the MCP.",
    "Resolve the two placeholders to literal absolute paths. Use packages/hosts/dist/src/cli.js from the built Badger checkout. Run this command yourself, preserving the publication and its hash:",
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
}): string {
  const args = [
    "badger-hosts",
    "preview-install",
    "--url",
    deploymentUrl(input.deploymentUrl),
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
  return shellCommand(args, input.shell);
}
export function localUninstallCommand(input: {
  workflowId: string;
  host: AgentHost;
  scope: InstallScope;
  shell?: CommandShell;
}): string {
  return shellCommand(
    [
      "badger-hosts",
      "preview-uninstall",
      "--workflow",
      input.workflowId,
      "--host",
      input.host,
      "--scope",
      input.scope,
    ],
    input.shell,
  );
}
