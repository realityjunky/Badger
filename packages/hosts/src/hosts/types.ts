/** Browser-safe host descriptor shapes shared by the dashboard and installer. */
export type InstallScope = "project" | "user";

export interface HostRoots {
  projectRoot: string;
  homeRoot: string;
  /** Generic host: skills directory resolved against the selected root. */
  skillsDir?: string;
  /** Generic host: JSON MCP configuration file resolved against the selected root. */
  mcpJson?: string;
}

export interface McpEntryOptions {
  deploymentUrl: string;
  command?: string;
  args?: string[];
  profile?: string;
  platform?: "posix" | "win32";
  mcpCliPath?: string;
  tokenSource?: "keyring" | "environment";
}

export interface HostMcpEntry {
  /** Entry value owned by Badger and compared with the configuration file. */
  value: Record<string, unknown>;
  /** Standalone configuration text for previews and dashboard setup. */
  render(): string;
}

export interface HostDescriptor {
  id: string;
  displayName: string;
  scopes: readonly InstallScope[];
  skillsDirectory(scope: InstallScope, roots: HostRoots): string;
  mcp?: {
    configurationPath(
      scope: InstallScope,
      roots: HostRoots,
    ): string | undefined;
    format: "json" | "toml";
    /** Host-specific entry shape and how it is added to and removed from the file. */
    entry(options: McpEntryOptions): HostMcpEntry;
  };
  tokenForwarding: "environment" | "credential-store" | "none";
  /** Optional non-interactive command used by trial runs. */
  trial?: { argv: readonly string[]; prompt: "argv" | "stdin" };
}

export type AgentHost = HostDescriptor["id"];
