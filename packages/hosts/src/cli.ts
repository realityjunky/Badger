#!/usr/bin/env node
import { readWorkflowBundle } from "@realityjunky/badger";
import {
  hostTargetSchema,
  installationScopes,
} from "@realityjunky/badger/operations";
import { parseArgs } from "node:util";
import { promises as fs } from "node:fs";
import path from "node:path";
import os from "node:os";
import { fileURLToPath } from "node:url";
import {
  listHosts,
  previewBundleInstall,
  previewInstall,
  previewUninstall,
  commitHostPlan,
  shellCommand,
  type McpProfile,
} from "./index.js";
import { saveHostPlan, readHostPlan, removeHostPlan } from "./plans.js";
import { downloadPublishedPackage } from "./publication.js";
import { installWithAgent } from "./agent-install.js";
import { runTrial } from "./trial.js";

const hostIds = listHosts()
  .map((host) => host.id)
  .join("|");
const help = `badger-hosts agent-install --url URL --workflow ID --publication ID --package-hash SHA256 --host ${hostIds} --scope ${installationScopes.join("|")} --platform windows|posix [--project DIR] [--home DIR] [--skills-dir DIR] [--mcp-json PATH] [--no-open]
badger-hosts preview-install --url URL --workflow ID --publication ID --package-hash SHA256 --host ${hostIds} --scope ${installationScopes.join("|")} [--project DIR] [--home DIR] [--skills-dir DIR] [--mcp-json PATH] [--command EXECUTABLE] [--arg VALUE ...] [--profile operator|auto|engineer|expert]
badger-hosts preview-install --bundle FILE.badgerpkg --host ${hostIds} --scope ${installationScopes.join("|")} [--project DIR] [--home DIR] [--skills-dir DIR] [--mcp-json PATH] [--url URL] [--command EXECUTABLE] [--arg VALUE ...] [--profile operator|auto|engineer|expert]
badger-hosts preview-uninstall --workflow ID --host HOST --scope SCOPE [--project DIR] [--home DIR] [--skills-dir DIR] [--mcp-json PATH]
badger-hosts commit --plan FILE --digest SHA256 --confirm
badger-hosts trial --installed DIR --fixture DIR --out REPORT.json [--host HOST] [--agent-command EXECUTABLE [--arg VALUE ...]] [--timeout-seconds N] [--keep] [--json]

agent-install opens a private browser form for the Operator token and installs on submission.
For manual previews, set BADGER_TOKEN in the local environment. Review every operation, then confirm the exact digest.
trial runs an installed workflow in a private temporary project through an Agent command and writes a hash-bound report.
Previewing a bundle verifies it locally without a token or network. Supply --url to also write a Badger MCP entry; without it the install is skills only.\n`;
try {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      url: { type: "string" },
      bundle: { type: "string" },
      workflow: { type: "string" },
      publication: { type: "string" },
      "package-hash": { type: "string" },
      host: { type: "string" },
      scope: { type: "string" },
      project: { type: "string" },
      home: { type: "string" },
      command: { type: "string" },
      arg: { type: "string", multiple: true },
      profile: { type: "string" },
      platform: { type: "string" },
      "skills-dir": { type: "string" },
      "mcp-json": { type: "string" },
      "no-open": { type: "boolean" },
      plan: { type: "string" },
      digest: { type: "string" },
      confirm: { type: "boolean" },
      installed: { type: "string" },
      fixture: { type: "string" },
      out: { type: "string" },
      "agent-command": { type: "string" },
      "timeout-seconds": { type: "string" },
      keep: { type: "boolean" },
      json: { type: "boolean" },
      help: { type: "boolean" },
    },
  });
  function required(name: keyof typeof values): string {
    const value = values[name];
    if (typeof value !== "string" || !value)
      throw new Error(`Supply --${name}`);
    return value;
  }
  function timeoutSeconds(): number | undefined {
    const raw = values["timeout-seconds"];
    if (raw === undefined) return undefined;
    if (!/^\d+$/u.test(raw))
      throw new Error("--timeout-seconds must be a positive whole number");
    const value = Number(raw);
    if (!Number.isSafeInteger(value) || value < 1)
      throw new Error("--timeout-seconds must be a positive whole number");
    return value;
  }
  function target() {
    return hostTargetSchema.parse({
      host: required("host"),
      scope: required("scope"),
      projectRoot: path.resolve(values.project ?? process.cwd()),
      homeRoot: path.resolve(values.home ?? os.homedir()),
      ...(values["skills-dir"] !== undefined
        ? { skillsDir: values["skills-dir"] }
        : {}),
      ...(values["mcp-json"] !== undefined
        ? { mcpJson: values["mcp-json"] }
        : {}),
    });
  }
  function publication() {
    return {
      workflowId: required("workflow"),
      publicationId: required("publication"),
      packageHash: required("package-hash"),
    };
  }
  const action = positionals[0];
  if (values.help || action === undefined) process.stdout.write(help);
  else if (positionals.length !== 1)
    throw new Error("Choose one host installer action");
  else if (action === "trial") {
    if (values.confirm)
      throw new Error("Trial runs write a report; there is nothing to confirm");
    const timeout = timeoutSeconds();
    const result = await runTrial({
      installed: required("installed"),
      fixture: required("fixture"),
      out: required("out"),
      ...(values.host ? { host: values.host } : {}),
      ...(values["agent-command"]
        ? { agentCommand: values["agent-command"] }
        : {}),
      ...(values.arg ? { args: values.arg } : {}),
      ...(timeout !== undefined ? { timeoutSeconds: timeout } : {}),
      ...(values.keep ? { keep: true } : {}),
    });
    if (values.json)
      process.stdout.write(
        JSON.stringify(
          {
            reportPath: result.reportPath,
            transcriptPath: result.transcriptPath,
            passed: result.passed,
            ...(result.tempProjectPath
              ? { tempProjectPath: result.tempProjectPath }
              : {}),
            report: result.report,
          },
          null,
          2,
        ) + "\n",
      );
    else {
      process.stdout.write(result.reportPath + "\n");
      if (result.tempProjectPath)
        process.stdout.write(result.tempProjectPath + "\n");
    }
    if (!result.passed) process.exitCode = 1;
  } else if (action === "agent-install") {
    const result = await installWithAgent({
      target: target(),
      publication: publication(),
      url: required("url"),
      platform: required("platform"),
      mcpCliPath: fileURLToPath(
        new URL("../../../mcp/dist/src/cli.js", import.meta.url),
      ),
      openBrowser: !values["no-open"],
      onTokenForm: (tokenFormUrl) =>
        process.stdout.write(JSON.stringify({ tokenFormUrl }) + "\n"),
    });
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else if (action === "commit") {
    if (values.confirm !== true)
      throw new Error(
        "Review the preview and pass --confirm to confirm its digest",
      );
    const file = required("plan");
    const plan = await readHostPlan(file);
    const result = await commitHostPlan(plan, {
      confirmed: true,
      digest: required("digest"),
    });
    await removeHostPlan(file);
    process.stdout.write(JSON.stringify(result, null, 2) + "\n");
  } else if (action === "preview-install" || action === "preview-uninstall") {
    if (values.confirm)
      throw new Error("Preview first; commit is a separate action");
    const selectedTarget = target();
    let plan;
    if (action === "preview-install" && values.bundle !== undefined) {
      if (
        values.workflow !== undefined ||
        values.publication !== undefined ||
        values["package-hash"] !== undefined
      )
        throw new Error(
          "A bundle carries its own workflow identity; omit --workflow, --publication, and --package-hash",
        );
      const bundle = readWorkflowBundle(
        await fs.readFile(path.resolve(values.bundle)),
      );
      plan = await previewBundleInstall({
        target: selectedTarget,
        bundle,
        ...(values.url !== undefined
          ? {
              deploymentUrl: values.url,
              ...(process.platform === "win32" && !values.command
                ? { platform: "win32" as const }
                : {}),
              ...(values.command ? { command: values.command } : {}),
              ...(values.arg ? { args: values.arg } : {}),
              ...(values.profile
                ? { profile: values.profile as McpProfile }
                : {}),
            }
          : {}),
      });
    } else if (action === "preview-install") {
      const selectedPublication = publication();
      const url = required("url");
      const snapshot = await downloadPublishedPackage(
        { url, token: process.env["BADGER_TOKEN"] ?? "" },
        selectedPublication,
      );
      plan = await previewInstall({
        target: selectedTarget,
        publication: selectedPublication,
        snapshot,
        deploymentUrl: url,
        ...(process.platform === "win32" && !values.command
          ? { platform: "win32" as const }
          : {}),
        ...(values.command ? { command: values.command } : {}),
        ...(values.arg ? { args: values.arg } : {}),
        ...(values.profile ? { profile: values.profile as McpProfile } : {}),
      });
    } else
      plan = await previewUninstall({
        target: selectedTarget,
        workflowId: required("workflow"),
      });
    const planFile = await saveHostPlan(plan);
    const commitArgs = [
      "badger-hosts",
      "commit",
      "--plan",
      planFile,
      "--digest",
      plan.preview.digest,
      "--confirm",
    ];
    const commitCommand = shellCommand(
      commitArgs,
      process.platform === "win32" ? "powershell" : "posix",
    );
    process.stdout.write(
      JSON.stringify(
        {
          preview: plan.preview,
          planFile,
          commitCommand,
          commitCommands: {
            posix: shellCommand(commitArgs),
            powershell: shellCommand(commitArgs, "powershell"),
          },
          message:
            values.bundle !== undefined
              ? "Review every local operation, then confirm this digest. Bundle installs need no token or network; set the host's Badger token only when an MCP entry is written. Sign-offs stay in the dashboard."
              : "Review every local operation, then confirm this digest. Set BADGER_TOKEN in the environment that starts your host. Sign-offs stay in the dashboard.",
        },
        null,
        2,
      ) + "\n",
    );
  } else
    throw new Error(
      "Choose agent-install, preview-install, preview-uninstall, commit, or trial",
    );
} catch (error) {
  const token = process.env["BADGER_TOKEN"];
  const message =
    error instanceof Error ? error.message : "Host operation failed";
  process.stderr.write(
    `Badger hosts: ${token ? message.replaceAll(token, "[redacted]") : message}\n`,
  );
  process.exitCode = 1;
}
