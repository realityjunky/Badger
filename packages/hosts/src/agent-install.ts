import { spawn } from "node:child_process";
import { randomBytes } from "node:crypto";
import { promises as fs } from "node:fs";
import {
  createServer,
  type IncomingMessage,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import path from "node:path";
import {
  commitHostPlan,
  deploymentUrl,
  downloadPublishedPackage,
  previewInstall,
  resolveHost,
  type HostRoots,
  type HostTarget,
  type PublishedIdentity,
} from "./index.js";
import { operatorCredential } from "./operator-credential.js";

interface AgentInstall {
  target: HostTarget;
  publication: PublishedIdentity;
  url: string;
  platform: string;
  mcpCliPath: string;
  openBrowser: boolean;
  onTokenForm: (url: string) => void;
}

function escapeHtml(value: string): string {
  return value
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;");
}

function page(response: ServerResponse, status: number, content: string) {
  response.writeHead(status, {
    "Content-Type": "text/html; charset=utf-8",
    "Cache-Control": "no-store",
    "Content-Security-Policy":
      "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
    "Referrer-Policy": "same-origin",
    "X-Content-Type-Options": "nosniff",
  });
  response.end(`<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>Install a Badger workflow</title>
<style>
  body { font: 1rem/1.5 system-ui, sans-serif; margin: 3rem auto; padding: 0 1rem; max-width: 38rem; color-scheme: light dark; }
  dd { margin: 0 0 .625rem; overflow-wrap: anywhere; }
  dt, label { font-weight: 600; }
  input, button { box-sizing: border-box; min-height: 44px; padding: .5rem; font: inherit; }
  input { display: block; width: 100%; margin: .5rem 0 1rem; }
  :focus-visible { outline: 3px solid Highlight; outline-offset: 3px; }
</style>
<main>${content}</main>
</html>`);
}

async function readToken(request: IncomingMessage): Promise<string> {
  const parts: Buffer[] = [];
  let bytes = 0;
  for await (const part of request) {
    const buffer = Buffer.from(part);
    bytes += buffer.length;
    if (bytes > 8192) throw new Error("Token form is too large");
    parts.push(buffer);
  }
  const token = new URLSearchParams(Buffer.concat(parts).toString("utf8"))
    .get("token")
    ?.trim();
  return token && /^[\x21-\x7e]+$/u.test(token) ? token : "";
}

function launchBrowser(url: string) {
  const command =
    process.platform === "win32"
      ? ["rundll32.exe", "url.dll,FileProtocolHandler"]
      : [process.platform === "darwin" ? "open" : "xdg-open"];
  const browser = spawn(command[0]!, [...command.slice(1), url], {
    detached: true,
    stdio: "ignore",
  });
  browser.on("error", () => {});
  browser.unref();
}

export async function installWithAgent(options: AgentInstall) {
  const url = deploymentUrl(options.url);
  const { target, publication } = options;
  const descriptor = resolveHost(target.host);
  if (!descriptor.scopes.includes(target.scope))
    throw new Error("Select project or user scope");
  const roots: HostRoots = {
    projectRoot: target.projectRoot,
    homeRoot: target.homeRoot,
    ...(target.skillsDir !== undefined ? { skillsDir: target.skillsDir } : {}),
    ...(target.mcpJson !== undefined ? { mcpJson: target.mcpJson } : {}),
  };
  const skills = descriptor.skillsDirectory(target.scope, roots);
  const mcpPath = descriptor.mcp?.configurationPath(target.scope, roots);
  const platform = process.platform === "win32" ? "windows" : "posix";
  if (platform !== options.platform)
    throw new Error("Run the installer on the platform selected in Badger");
  if (
    ![publication.workflowId, publication.publicationId].every((id) =>
      /^[A-Za-z0-9_-]{1,200}$/u.test(id),
    ) ||
    !/^[a-f0-9]{64}$/u.test(publication.packageHash)
  )
    throw new Error("Select a published workflow with a valid package hash");
  const root =
    target.scope === "project" ? target.projectRoot : target.homeRoot;
  if (!(await fs.stat(root).catch(() => null))?.isDirectory())
    throw new Error("The selected host root must already exist");
  const destination = path.join(
    path.resolve(root, skills),
    `badger-${publication.workflowId}`,
  );
  const form = `<h1>Install a Badger workflow</h1>
<dl>
<dt>Badger deployment</dt><dd>${escapeHtml(url)}</dd>
<dt>Install location</dt><dd>${escapeHtml(destination)}</dd>
<dt>Published package SHA-256</dt><dd><code>${publication.packageHash}</code></dd>
</dl>
<p>Submitting your Operator token confirms this installation. An existing compatible Badger MCP keeps its current credentials. If Badger sets up the MCP, it saves the token in this computer’s credential store.</p>
<form method="post" autocomplete="off">
<label for="token">Badger Operator token</label>
<input type="password" id="token" name="token" autocomplete="off" spellcheck="false" required autofocus>
<button type="submit">Install workflow</button>
</form>`;

  return await new Promise<
    Awaited<ReturnType<typeof commitHostPlan>> & { previewDigest: string }
  >((resolve, reject) => {
    const formPath = `/install/${randomBytes(24).toString("hex")}`;
    let origin = "";
    let installing = false;
    const server = createServer(
      {
        maxHeaderSize: 8192,
        requestTimeout: 15_000,
        headersTimeout: 10_000,
      },
      (request, response) => {
        void handle(request, response).catch(() => {
          if (!response.headersSent)
            page(response, 400, "<h1>Invalid request</h1>");
        });
      },
    );
    const timeout = setTimeout(() => {
      if (!installing) {
        close();
        reject(
          new Error("The local token form expired. Start the installer again"),
        );
      }
    }, 10 * 60_000);

    function close() {
      clearTimeout(timeout);
      server.close();
    }

    async function handle(request: IncomingMessage, response: ServerResponse) {
      if (
        `http://${request.headers.host}` !== origin ||
        request.url !== formPath
      ) {
        page(response, 404, "<h1>Page unavailable</h1>");
        return;
      }
      if (request.method === "GET") {
        page(response, 200, form);
        return;
      }
      if (
        request.method !== "POST" ||
        request.headers.origin !== origin ||
        request.headers["content-type"] !== "application/x-www-form-urlencoded"
      ) {
        page(
          response,
          403,
          "<h1>Submit the token from the local installation form</h1>",
        );
        return;
      }
      const token = await readToken(request);
      if (installing) {
        page(response, 409, "<h1>Installation in progress</h1>");
        return;
      }
      if (!token) {
        page(
          response,
          400,
          `<p role="alert">Enter your Operator token.</p>${form}`,
        );
        return;
      }
      installing = true;
      try {
        const snapshot = await downloadPublishedPackage(
          { url, token },
          publication,
        );
        const forwardsCredential = descriptor.tokenForwarding !== "none";
        const plan = await previewInstall({
          target,
          publication,
          snapshot,
          deploymentUrl: url,
          command: process.execPath,
          args: [options.mcpCliPath],
          ...(forwardsCredential ? { tokenSource: "keyring" as const } : {}),
        });
        let credential;
        if (
          forwardsCredential &&
          mcpPath !== undefined &&
          !plan.preview.reusesExistingMcp
        ) {
          if (!(await fs.stat(options.mcpCliPath).catch(() => null))?.isFile())
            throw new Error(
              "Build the Badger MCP before installing its configuration",
            );
          credential = await operatorCredential(url, target.host).catch(() => {
            throw new Error(
              "Open the system credential store on the Run computer",
            );
          });
        }
        const previous = await credential?.getPassword();
        await credential?.setPassword(token);
        let result;
        try {
          result = await commitHostPlan(plan, {
            confirmed: true,
            digest: plan.preview.digest,
          });
        } catch (error) {
          if (
            credential &&
            previous !== token &&
            (await credential.getPassword()) === token
          ) {
            if (previous) await credential.setPassword(previous);
            else await credential.deletePassword();
          }
          throw error;
        }
        const connection = result.reusesExistingMcp
          ? "<p>Your existing Badger MCP credentials determine Run access.</p>"
          : "";
        page(
          response,
          200,
          `<h1>Workflow installed</h1><p>${escapeHtml(result.packageDirectory)}</p>${connection}<p>You can close this tab.</p>`,
        );
        resolve({ ...result, previewDigest: plan.preview.digest });
      } catch (error) {
        const message =
          error instanceof Error
            ? error.message.replaceAll(token, "[redacted]")
            : "The installer could not finish";
        page(
          response,
          400,
          `<h1>Installation stopped</h1><p>${escapeHtml(message)}</p>`,
        );
        reject(new Error(message));
      } finally {
        close();
      }
    }

    server.once("error", (error) => {
      close();
      reject(error);
    });
    server.listen(0, "127.0.0.1", () => {
      origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
      const tokenFormUrl = `${origin}${formPath}`;
      options.onTokenForm(tokenFormUrl);
      if (options.openBrowser) launchBrowser(tokenFormUrl);
    });
  });
}
