import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  isolatedCheckerCase,
  withCertificationContext,
} from "../../dist/src/eval/sandbox.js";

async function handleRequest() {
  const chunks = [];
  let bytes = 0;
  for await (const chunk of process.stdin) {
    bytes += chunk.length;
    assert(bytes <= 33 * 1024 * 1024, "Checker request too large");
    chunks.push(chunk);
  }
  const { runnerHash, args, files } = JSON.parse(
    Buffer.concat(chunks).toString("utf8"),
  );
  const runner = await fs.readFile(
    new URL("./checker-case.mjs", import.meta.url),
    "utf8",
  );
  assert(
    runnerHash === createHash("sha256").update(runner).digest("hex"),
    "Checker runner mismatch",
  );
  assert(
    Array.isArray(args) &&
      args.length === 3 &&
      args.every(
        (item) =>
          typeof item === "string" &&
          item.length > 0 &&
          item.length <= 256 &&
          !item.includes("\0"),
      ),
    "Invalid checker case",
  );
  const required = new Set([
    "reference/workflow-protocol.json",
    "scripts/workflow-runtime.mjs",
    "scripts/workflow-local-checker.mjs",
  ]);
  const entries = Object.entries(files);
  assert(entries.length <= 1024, "Too many checker files");
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "badger-checker-input-"),
  );
  try {
    for (const [file, data] of entries) {
      assert(
        required.delete(file) ||
          (file.length < 400 &&
            /^implementation\/(?:[A-Za-z0-9_-][A-Za-z0-9_.-]*\/)*[A-Za-z0-9_-][A-Za-z0-9_.-]*\.mjs$/u.test(
              file,
            )),
        "Invalid checker path",
      );
      assert(typeof data === "string", "Expected encoded file");
      const dest = path.join(directory, file);
      await fs.mkdir(path.dirname(dest), { recursive: true, mode: 0o700 });
      await fs.writeFile(dest, Buffer.from(data, "base64"), {
        flag: "wx",
        mode: 0o600,
      });
    }
    assert(required.size === 0, "Incomplete checker request");
    const { stdout } = await withCertificationContext(
      {
        tempDirectory: directory + "-scratch",
        timeLimitMilliseconds: 45000,
        childTimeLimitMilliseconds: 45000,
        memoryLimitBytes: 512 * 1024 * 1024,
        outputLimitBytes: 4 * 1024 * 1024,
      },
      undefined,
      () => isolatedCheckerCase(directory, runner, args),
    );
    return { stdout };
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
    await fs.rm(directory + "-scratch", { recursive: true, force: true });
  }
}

try {
  process.stdout.write(JSON.stringify(await handleRequest()));
} catch (error) {
  process.stdout.write(
    JSON.stringify({ error: String(error.message).slice(0, 2400) }),
  );
}
