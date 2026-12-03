import { execFileSync } from "node:child_process";
import { expect, it } from "vitest";
import {
  localInstallCommand,
  localInstallPrompt,
  localUninstallCommand,
  renderMcpConfiguration,
} from "../src/configuration.js";

const input = {
  deploymentUrl: "https://badger.example/team",
  workflowId: "workflow's $name",
  publicationId: "publication",
  packageHash: "a".repeat(64),
  host: "codex" as const,
  scope: "project" as const,
  mcpCliPath: "C:\\Agent's tools\\badger-mcp\\cli.js",
};
let pwsh = false;
try {
  execFileSync(
    "pwsh",
    ["-NoProfile", "-Command", "$PSVersionTable.PSVersion.ToString()"],
    { stdio: "ignore" },
  );
  pwsh = true;
} catch {
  /* Optional platform executable. */
}

it("renders executable PowerShell commands with literal arguments and node for Windows", () => {
  expect(localInstallCommand({ ...input, shell: "powershell" })).toContain(
    "& 'badger-hosts'",
  );
  expect(localInstallCommand({ ...input, shell: "powershell" })).toContain(
    "'--command' 'node' '--arg' 'C:\\Agent''s tools\\badger-mcp\\cli.js'",
  );
  expect(localUninstallCommand({ ...input, shell: "powershell" })).toContain(
    "'workflow''s $name'",
  );
  expect(
    JSON.parse(
      renderMcpConfiguration("claude", {
        deploymentUrl: input.deploymentUrl,
        platform: "win32",
        mcpCliPath: input.mcpCliPath,
      }),
    ).mcpServers.badger,
  ).toMatchObject({ command: "node", args: [input.mcpCliPath] });
});

it("hands the Agent the exact publication and scope without a local MCP path or token", () => {
  const prompt = localInstallPrompt({
    ...input,
    workflowId: "workflow-1",
    shell: "powershell",
    scope: "user",
  });
  expect(prompt).toContain("'agent-install'");
  expect(prompt).toContain("'--publication' 'publication'");
  expect(prompt).toContain(`'--package-hash' '${input.packageHash}'`);
  expect(prompt).toContain(
    "'--host' 'codex' '--scope' 'user' '--platform' 'windows'",
  );
  expect(prompt).toContain("private browser form");
  expect(prompt).not.toContain(input.mcpCliPath);
  expect(prompt).not.toContain("BADGER_TOKEN");
});

it.skipIf(!pwsh)(
  "executes install and uninstall PowerShell forms without expanding quoted arguments",
  () => {
    for (const command of [
      localInstallCommand({ ...input, shell: "powershell" }),
      localUninstallCommand({ ...input, shell: "powershell" }),
    ]) {
      const output = execFileSync(
        "pwsh",
        [
          "-NoProfile",
          "-Command",
          `function badger-hosts { ConvertTo-Json -InputObject @($args) -Compress }; ${command}`,
        ],
        { encoding: "utf8" },
      );
      expect(JSON.parse(output)).toContain(input.workflowId);
    }
  },
);
