import { promises as fs } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { readProtectedProjectFile } from "../engine/protected-project-path.js";
import type { WorkflowLocalChecker } from "../types.js";
import { sha256 } from "../util.js";

export async function withCheckedLocalModule<T>(
  packageRoot: string,
  checker: WorkflowLocalChecker,
  invoke: (
    helpers: Record<string, (input: Record<string, unknown>) => Promise<T>>,
  ) => Promise<T>,
): Promise<T> {
  const directory = await fs.mkdtemp(
    path.join(tmpdir(), "badger-local-checker-"),
  );
  try {
    for (const source of [checker, ...(checker.dependencies ?? [])]) {
      if (
        !source.path.startsWith("implementation/") ||
        !source.path.endsWith(".mjs")
      )
        throw new Error("Expected a packaged checker module");
      const { bytes } = await readProtectedProjectFile(
        packageRoot,
        source.path,
        8 * 1024 * 1024,
        { label: "Packaged local checker" },
      );
      if (sha256(bytes) !== source.sha256)
        throw new Error(
          "Installed local checker bytes changed: " + source.path,
        );
      const copy = path.join(directory, source.path);
      await fs.mkdir(path.dirname(copy), { recursive: true, mode: 0o700 });
      await fs.writeFile(copy, bytes, { flag: "wx", mode: 0o600 });
    }
    const helpers = await import(
      pathToFileURL(path.join(directory, checker.path)).href
    );
    return await invoke(helpers);
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
}
