#!/usr/bin/env node
import { hostname } from "node:os";
import { domainToASCII } from "node:url";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import {
  parseMcpProfiles,
  profileTokenField,
} from "@realityjunky/badger-hosts/configuration";
import { readOperatorToken } from "@realityjunky/badger-hosts";
import { ConfigurationError, validAgentHost } from "./api.js";
import { createBadgerMcp } from "./index.js";

/** A machine name outside printable ASCII is sent in its IDNA form. */
function defaultAgentHost(): string {
  const name = hostname();
  if (validAgentHost(name)) return name;
  const ascii = domainToASCII(name);
  return validAgentHost(ascii) ? ascii : "unnamed-host";
}

/** An optional limit on bytes returned inline before spilling to a file. */
function maxInlineBytes(): number | undefined {
  const raw = process.env["BADGER_MCP_MAX_INLINE_BYTES"];
  if (raw === undefined || raw === "") return undefined;
  if (!/^\d+$/u.test(raw))
    throw new ConfigurationError(
      "BADGER_MCP_MAX_INLINE_BYTES must be a whole number of bytes",
    );
  const value = Number(raw);
  if (!Number.isSafeInteger(value) || value < 1024 || value > 16 * 1024 * 1024)
    throw new ConfigurationError(
      "BADGER_MCP_MAX_INLINE_BYTES must be between 1024 and 16777216",
    );
  return value;
}

try {
  const profile = process.env["BADGER_MCP_PROFILE"] ?? "auto";
  let profiles;
  try {
    profiles = parseMcpProfiles(profile);
  } catch {
    throw new ConfigurationError(
      "BADGER_MCP_PROFILE must be auto or a comma-separated list of engineer, expert, and operator",
    );
  }
  const url = process.env["BADGER_URL"] ?? "";
  const field = profileTokenField(profiles);
  let token = (process.env[field] ?? process.env["BADGER_TOKEN"] ?? "").trim();
  if (process.env["BADGER_TOKEN_SOURCE"] === "keyring") {
    if (profile !== "operator")
      throw new ConfigurationError(
        "Select the Operator profile for this installation",
      );
    try {
      token = await readOperatorToken(url);
    } catch {
      throw new ConfigurationError(
        "Open the system credential store for Badger",
      );
    }
    if (!token)
      throw new ConfigurationError(
        "Use Install locally to enter an Operator token",
      );
  }
  if (!token)
    throw new ConfigurationError(`Set ${field} in the MCP configuration`);
  const server = createBadgerMcp({
    profile,
    url,
    token,
    agentHost: process.env["BADGER_AGENT_HOST"] ?? defaultAgentHost(),
    maxInlineBytes: maxInlineBytes(),
  });
  let stopping = false;
  const shutdown = () => {
    if (stopping) return;
    stopping = true;
    void server
      .close()
      .catch(() => {
        process.stderr.write(
          "Badger MCP could not remove its temporary results.\n",
        );
        process.exitCode = 1;
      })
      .finally(() => process.stdin.pause());
  };
  process.stdin.once("end", shutdown);
  process.stdin.once("close", shutdown);
  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
  await server.connect(new StdioServerTransport());
} catch (error) {
  // stdout belongs to MCP, and configuration may contain credentials, so
  // only messages that name a setting, never its value, are shown.
  process.stderr.write(
    error instanceof ConfigurationError
      ? `Badger MCP could not start: ${error.message}.\n`
      : "Badger MCP could not start. Check BADGER_URL, BADGER_TOKEN, and BADGER_AGENT_HOST.\n",
  );
  process.exitCode = 1;
}
