import {
  deploymentUrl,
  parseMcpProfiles,
  profileTokenField,
} from "../mcp-options.js";
import type { HostDescriptor, HostMcpEntry, McpEntryOptions } from "./types.js";

export interface McpEntryShape {
  includeType: boolean;
  envVars: boolean;
  tokenForwarding: HostDescriptor["tokenForwarding"];
}

export function buildMcpEntry(
  options: McpEntryOptions,
  shape: McpEntryShape,
): Record<string, unknown> {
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
  const forwarding = shape.tokenForwarding;
  const keyring = options.tokenSource === "keyring" && forwarding !== "none";
  if (keyring && profile !== "operator")
    throw new Error("The installed credential is for the Operator profile");
  const entry: Record<string, unknown> = {};
  if (shape.includeType) entry.type = "stdio";
  entry.command = command;
  entry.args = [...args];
  if (shape.envVars && options.tokenSource && forwarding !== "none")
    entry.env_vars = [keyring ? "DBUS_SESSION_BUS_ADDRESS" : "BADGER_TOKEN"];
  const forwardedEnvironment =
    options.tokenSource === "environment" && forwarding === "environment";
  entry.env = {
    BADGER_URL: deploymentUrl(options.deploymentUrl),
    BADGER_MCP_PROFILE: profiles.join(","),
    ...(keyring
      ? { BADGER_TOKEN_SOURCE: "keyring" as const }
      : forwardedEnvironment
        ? shape.envVars
          ? {}
          : { BADGER_TOKEN: "${BADGER_TOKEN}" }
        : { [profileTokenField(profiles)]: "" }),
  };
  return entry;
}

export function jsonMcpEntry(value: Record<string, unknown>): HostMcpEntry {
  return {
    value,
    render: () =>
      JSON.stringify({ mcpServers: { badger: value } }, null, 2) + "\n",
  };
}

export function tomlMcpEntry(value: Record<string, unknown>): HostMcpEntry {
  return {
    value,
    render() {
      const environment = Object.entries(value.env as Record<string, unknown>)
        .map(([name, setting]) => `${name} = ${JSON.stringify(setting)}\n`)
        .join("");
      const forwarding = value.env_vars
        ? `env_vars = ${JSON.stringify(value.env_vars)}\n`
        : "";
      return `[mcp_servers.badger]\ncommand = ${JSON.stringify(value.command)}\nargs = ${JSON.stringify(value.args)}\n${forwarding}\n[mcp_servers.badger.env]\n${environment}`;
    },
  };
}
