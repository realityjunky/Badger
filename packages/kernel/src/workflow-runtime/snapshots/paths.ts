import path from "node:path";

import { sha256, stableValue } from "../../util.js";

import { HASH_PATTERN, MAX_SNAPSHOT_PATH_BYTES } from "./shared.js";

export function canonicalJson(value: unknown): string {
  return `${JSON.stringify(stableValue(value), null, 2)}\n`;
}

// stableValue-based on purpose: recorded snapshot policy hashes depend on it,
// so it is not util.ts's code-unit canonicalHash.
export function canonicalHash(value: unknown, tag: string): string {
  return sha256(`${tag}\n${JSON.stringify(stableValue(value))}`);
}

export function isInside(root: string, target: string): boolean {
  const relative = path.relative(path.resolve(root), path.resolve(target));
  return (
    relative === "" ||
    (!path.isAbsolute(relative) &&
      relative !== ".." &&
      !relative.startsWith(`..${path.sep}`))
  );
}

export function portableRelative(root: string, target: string): string {
  return path.relative(root, target).split(path.sep).join("/");
}

export function relativePath(
  value: string,
  label: string,
  allowRoot = false,
): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > MAX_SNAPSHOT_PATH_BYTES ||
    value.includes("\\") ||
    value.includes("\u0000") ||
    path.posix.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    value.startsWith("~")
  ) {
    throw new Error(`${label} must be a safe relative path`);
  }
  if (allowRoot && value === ".") return value;
  const segments = value.split("/");
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    throw new Error(`${label} must be a normalized relative path`);
  }
  return value;
}

export function hashValue(value: unknown, label: string): string {
  if (typeof value !== "string" || !HASH_PATTERN.test(value)) {
    throw new Error(`${label} must be a SHA-256 hash`);
  }
  return value;
}

export function nonNegativeInteger(value: unknown, label: string): number {
  if (typeof value !== "number" || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${label} must be a non-negative integer`);
  }
  return value;
}

export function relativeGitPath(
  repositoryRelative: string,
  repositoryPath: string,
): string | null {
  return repositoryRelative === "."
    ? repositoryPath
    : repositoryPath === repositoryRelative
      ? "."
      : repositoryPath.startsWith(`${repositoryRelative}/`)
        ? repositoryPath.slice(repositoryRelative.length + 1)
        : null;
}

export function isGitMetadataPath(relative: string): boolean {
  return relative.split("/").includes(".git");
}
