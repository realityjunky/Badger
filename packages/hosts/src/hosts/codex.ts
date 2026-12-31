import { buildMcpEntry, tomlMcpEntry } from "./entry.js";
import type { HostDescriptor } from "./types.js";

const tokenForwarding = "environment" as const;

export const codexHost: HostDescriptor = {
  id: "codex",
  displayName: "Codex",
  scopes: ["project", "user"],
  skillsDirectory: () => ".agents/skills",
  mcp: {
    configurationPath: () => ".codex/config.toml",
    format: "toml",
    entry: (options) =>
      tomlMcpEntry(
        buildMcpEntry(options, {
          includeType: false,
          envVars: true,
          tokenForwarding,
        }),
      ),
  },
  tokenForwarding,
  trial: { argv: ["codex", "exec", "{prompt}"], prompt: "argv" },
};
