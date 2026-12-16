import type { NodeTemplate, WorkflowProtocol } from "../types.js";
import { checkerEvidenceProblems } from "./checker-outcomes.js";
import { sha256 } from "../util.js";
import { validateWorkflowVerificationRequirement } from "../workflow-runtime/verification-receipts.js";
import {
  validatePackageImplementationFiles,
  packageImplementationPath,
  type PackageImplementationFile,
  type PackageFileChange,
} from "../authoring/findings.js";

type CheckerNodes = readonly Pick<NodeTemplate, "guardrails">[];

function checkerSources(nodes: CheckerNodes) {
  const expected = new Map<string, string>();
  for (const node of nodes) {
    for (const guard of node.guardrails) {
      const checker = guard.verification?.localChecker;
      if (!checker) continue;
      validateWorkflowVerificationRequirement(guard.verification);
      for (const source of [checker, ...(checker.dependencies ?? [])]) {
        packageImplementationPath(source.path);
        const hash = expected.get(source.path);
        if (hash !== undefined && hash !== source.sha256)
          throw new Error(
            "Conflicting local checker hashes for " + source.path,
          );
        expected.set(source.path, source.sha256);
      }
    }
  }
  return expected;
}

/** Compare the same raw file bytes at mapping, preview and generation. */
export function checkPackageImplementation(
  input: CheckerNodes | WorkflowProtocol,
  files: readonly PackageImplementationFile[],
) {
  const nodes = "nodes" in input ? input.nodes : input;
  validatePackageImplementationFiles(files);
  const inventory = files.map(({ path, content }) => ({
    path,
    sha256: sha256(content),
    bytes: Buffer.byteLength(content),
  }));
  const actual = new Map(inventory.map((file) => [file.path, file.sha256]));
  const expected = checkerSources(nodes);
  const problems = "nodes" in input ? checkerEvidenceProblems(input) : [];
  for (const [path, hash] of expected) {
    if (!actual.has(path))
      problems.push("Missing bound local checker or dependency: " + path);
    else if (actual.get(path) !== hash)
      problems.push(
        "Bound local checker differs from approved package bytes: " + path,
      );
  }
  return { inventory, problems, hasCheckers: expected.size > 0 };
}

/** A pre-build edit can supply only modules pinned by the map. Other files
 * can be retained from a verified publication or explicitly removed. */
export function prepareCheckerFiles(
  nodes: CheckerNodes,
  base: readonly PackageImplementationFile[],
  changes: readonly PackageFileChange[],
) {
  const expected = checkerSources(nodes);
  if (!expected.size)
    throw new Error("Bind a local checker in the workflow map first.");
  validatePackageImplementationFiles(base);
  const files = new Map(base.map((file) => [file.path, file]));
  const seen = new Set<string>();
  for (const { path, content, previousHash } of changes) {
    const key = packageImplementationPath(path).toLowerCase();
    if (seen.has(key))
      throw new Error("Each implementation path can change only once.");
    seen.add(key);
    const old = files.get(path);
    if (
      (old ? sha256(old.content) : null) !== previousHash ||
      (!old && content === null)
    )
      throw new Error(
        "The previous implementation hash does not match " + path,
      );
    if (content === null) {
      files.delete(path);
      continue;
    }
    if (
      /\u0000|\p{Cs}/u.test(content) ||
      sha256(content) !== expected.get(path)
    )
      throw new Error(
        "Supply exact UTF-8 bytes for a checker or dependency bound in the map: " +
          path,
      );
    files.set(path, { path, content });
  }
  const result = [...files.values()];
  validatePackageImplementationFiles(result);
  return result;
}
