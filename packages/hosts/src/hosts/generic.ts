import { buildMcpEntry, jsonMcpEntry } from "./entry.js";
import type { HostDescriptor } from "./types.js";

const tokenForwarding = "none" as const;

export const genericHost: HostDescriptor = {
  id: "generic",
  displayName: "Generic Agent Skills",
  scopes: ["project", "user"],
  skillsDirectory(_scope, roots) {
    if (!roots.skillsDir?.trim())
      throw new Error(
        "Set --skills-dir for the generic host to the skills directory",
      );
    return roots.skillsDir;
  },
  mcp: {
    configurationPath: (_scope, roots) => roots.mcpJson || undefined,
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
