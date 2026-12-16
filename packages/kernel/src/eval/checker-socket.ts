import { createConnection } from "node:net";
import { readProtectedProjectFile } from "../engine/protected-project-path.js";
import type { WorkflowProtocol } from "../types.js";
import { sha256 } from "../util.js";
import { checkerTimeRemaining } from "./sandbox.js";

export async function requestCheckerCase(
  socketPath: string,
  root: string,
  protocol: WorkflowProtocol,
  runner: string,
  args: string[],
) {
  const files: Record<string, string> = {};
  const paths = new Set([
    "reference/workflow-protocol.json",
    "scripts/workflow-runtime.mjs",
    "scripts/workflow-local-checker.mjs",
  ]);
  for (const node of protocol.nodes) {
    if (node.disabled) continue;
    for (const guard of node.guardrails) {
      const checker = guard.verification?.localChecker;
      if (checker)
        for (const file of [checker, ...(checker.dependencies ?? [])])
          paths.add(file.path);
    }
  }
  let size = 0;
  for (const file of paths) {
    const { bytes } = await readProtectedProjectFile(
      root,
      file,
      8 * 1024 * 1024,
      { label: "Checker package input" },
    );
    size += bytes.length;
    if (size > 24 * 1024 * 1024)
      throw new Error("Checker inputs exceed 24 MiB");
    files[file] = bytes.toString("base64");
  }
  const timeout = checkerTimeRemaining();
  if (timeout <= 0) throw new Error("Evaluation exceeded its total time limit");
  const socket = createConnection({ path: socketPath });
  const timer = setTimeout(
    () => socket.destroy(new Error("Checker host timed out")),
    timeout,
  );
  try {
    socket.end(JSON.stringify({ runnerHash: sha256(runner), args, files }));
    const chunks: Buffer[] = [];
    let length = 0;
    for await (const chunk of socket) {
      length += chunk.length;
      if (length > 4 * 1024 * 1024)
        throw new Error("Checker host exceeded its output limit");
      chunks.push(chunk);
    }
    const response = JSON.parse(Buffer.concat(chunks).toString("utf8"));
    if (typeof response.stdout !== "string")
      throw new Error(response.error ?? "Invalid checker response");
    return { stdout: response.stdout };
  } finally {
    clearTimeout(timer);
    socket.destroy();
  }
}
