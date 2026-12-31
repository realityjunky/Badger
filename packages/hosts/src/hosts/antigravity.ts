import { buildMcpEntry, jsonMcpEntry } from "./entry.js";
import type { HostDescriptor } from "./types.js";

const tokenForwarding = "environment" as const;

export const antigravityHost: HostDescriptor = {
  id: "antigravity",
  displayName: "Antigravity",
  scopes: ["project", "user"],
  skillsDirectory: (scope) =>
    scope === "project" ? ".agents/skills" : ".gemini/config/skills",
  mcp: {
    configurationPath: (scope) =>
      scope === "project"
        ? ".agents/mcp_config.json"
        : ".gemini/config/mcp_config.json",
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
};
