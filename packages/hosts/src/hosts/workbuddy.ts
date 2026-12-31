import { buildMcpEntry, jsonMcpEntry } from "./entry.js";
import type { HostDescriptor } from "./types.js";

const tokenForwarding = "environment" as const;

export const workbuddyHost: HostDescriptor = {
  id: "workbuddy",
  displayName: "WorkBuddy",
  scopes: ["project", "user"],
  skillsDirectory: () => ".codebuddy/skills",
  mcp: {
    configurationPath: (scope) =>
      scope === "project" ? ".mcp.json" : ".codebuddy/.mcp.json",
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
