import { buildMcpEntry, jsonMcpEntry } from "./entry.js";
import type { HostDescriptor } from "./types.js";

const tokenForwarding = "environment" as const;

export const claudeHost: HostDescriptor = {
  id: "claude",
  displayName: "Claude Code",
  scopes: ["project", "user"],
  skillsDirectory: () => ".claude/skills",
  mcp: {
    configurationPath: (scope) =>
      scope === "project" ? ".mcp.json" : ".claude.json",
    format: "json",
    entry: (options) =>
      jsonMcpEntry(
        buildMcpEntry(options, {
          includeType: true,
          envVars: false,
          tokenForwarding,
        }),
      ),
  },
  tokenForwarding,
  trial: { argv: ["claude", "-p", "{prompt}"], prompt: "argv" },
};
