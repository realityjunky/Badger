import path from "node:path";

import type { WorkflowContentSnapshotLimits } from "../../types.js";

import {
  MAX_SNAPSHOT_DURATION_MS,
  MAX_SNAPSHOT_FILE_BYTES,
  MAX_SNAPSHOT_MANIFEST_BYTES,
  MAX_SNAPSHOT_OMISSION_ENTRIES,
  MAX_SNAPSHOT_TOTAL_BYTES,
  MAX_SNAPSHOT_VISITED_NODES,
  MIN_SNAPSHOT_OMISSION_ENTRIES,
} from "./shared.js";

type SnapshotPatternToken =
  | { kind: "literal"; value: string }
  | { kind: "question" | "star" | "globstar" | "globstar-slash" };

export type SnapshotPatternMatcher = (
  relative: string,
  hasBudget?: () => boolean,
) => boolean;

export function positiveBound(
  value: unknown,
  key: keyof WorkflowContentSnapshotLimits,
): number {
  const hardMax =
    key === "maxFiles"
      ? MAX_SNAPSHOT_VISITED_NODES
      : key === "maxFileBytes"
        ? MAX_SNAPSHOT_FILE_BYTES
        : key === "maxTotalBytes"
          ? MAX_SNAPSHOT_TOTAL_BYTES
          : key === "maxManifestBytes"
            ? MAX_SNAPSHOT_MANIFEST_BYTES
            : key === "maxVisitedNodes"
              ? MAX_SNAPSHOT_VISITED_NODES
              : key === "maxDurationMs"
                ? MAX_SNAPSHOT_DURATION_MS
                : MAX_SNAPSHOT_OMISSION_ENTRIES;
  if (
    typeof value !== "number" ||
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > hardMax
  ) {
    throw new Error(
      `Invalid Workflow content snapshot limits: ${key} must be a positive bounded integer`,
    );
  }
  if (key === "maxOmissionEntries" && value < MIN_SNAPSHOT_OMISSION_ENTRIES) {
    throw new Error(
      "Invalid Workflow content snapshot limits: maxOmissionEntries must reserve two integrity entries",
    );
  }
  return value;
}

export function normalizeSnapshotPattern(
  value: unknown,
  label: string,
): string {
  if (
    typeof value !== "string" ||
    value.length === 0 ||
    Buffer.byteLength(value, "utf8") > 512 ||
    value.includes("\\") ||
    value.includes("\u0000") ||
    path.posix.isAbsolute(value) ||
    path.win32.isAbsolute(value) ||
    value.startsWith("~")
  ) {
    throw new Error(`${label} must be a bounded relative pattern`);
  }
  const segments = value.split("/");
  if (
    segments.some(
      (segment) => segment.length === 0 || segment === "." || segment === "..",
    )
  ) {
    throw new Error(`${label} must not contain empty or traversal segments`);
  }
  if (
    [...value].filter((character) => character === "*" || character === "?")
      .length > 64
  ) {
    throw new Error(`${label} contains too many wildcards`);
  }
  return value;
}

function epsilonClosure(
  tokens: readonly SnapshotPatternToken[],
  positions: ReadonlySet<number>,
  checkpoint?: () => boolean,
): Set<number> | null {
  const closure = new Set(positions);
  const pending = [...positions];
  while (pending.length > 0) {
    if (checkpoint && !checkpoint()) return null;
    const position = pending.pop()!;
    const token = tokens[position];
    if (
      token &&
      (token.kind === "star" ||
        token.kind === "globstar" ||
        token.kind === "globstar-slash") &&
      !closure.has(position + 1)
    ) {
      closure.add(position + 1);
      pending.push(position + 1);
    }
  }
  return closure;
}

function cooperativePatternCheckpoint(hasBudget: () => boolean): () => boolean {
  let operationsUntilCheck = 0;
  return () => {
    if (operationsUntilCheck > 0) {
      operationsUntilCheck -= 1;
      return true;
    }
    if (!hasBudget()) return false;
    operationsUntilCheck = 63;
    return true;
  };
}

function patternTokens(normalized: string): SnapshotPatternToken[] {
  const tokens: SnapshotPatternToken[] = [];
  for (let index = 0; index < normalized.length; index += 1) {
    const character = normalized[index]!;
    if (character === "*" && normalized[index + 1] === "*") {
      index += 1;
      if (normalized[index + 1] === "/") {
        index += 1;
        tokens.push({ kind: "globstar-slash" });
      } else {
        tokens.push({ kind: "globstar" });
      }
    } else if (character === "*") {
      tokens.push({ kind: "star" });
    } else if (character === "?") {
      tokens.push({ kind: "question" });
    } else {
      tokens.push({ kind: "literal", value: character });
    }
  }
  return tokens;
}

function advancePattern(
  tokens: readonly SnapshotPatternToken[],
  positions: ReadonlySet<number>,
  character: string,
): Set<number> | null {
  const next = new Set<number>();
  for (const position of positions) {
    const token = tokens[position];
    if (!token) continue;
    if (token.kind === "literal" && token.value === character) {
      next.add(position + 1);
    } else if (token.kind === "question" && character !== "/") {
      next.add(position + 1);
    } else if (token.kind === "star" && character !== "/") {
      next.add(position);
    } else if (token.kind === "globstar") {
      next.add(position);
    } else if (token.kind === "globstar-slash") {
      next.add(position);
      if (character === "/") next.add(position + 1);
    }
  }
  return epsilonClosure(tokens, next);
}

export function compileWorkflowContentSnapshotPattern(
  pattern: string,
): SnapshotPatternMatcher {
  const normalized = normalizeSnapshotPattern(
    pattern,
    "Workflow content snapshot pattern",
  );
  const tokens = patternTokens(normalized);
  return (relative: string, hasBudget?: () => boolean): boolean => {
    const checkpoint = hasBudget
      ? cooperativePatternCheckpoint(hasBudget)
      : undefined;
    if (checkpoint && !checkpoint()) return false;
    let positions = epsilonClosure(tokens, new Set([0]), checkpoint);
    if (positions === null) return false;
    for (const character of relative) {
      if (checkpoint && !checkpoint()) return false;
      positions = advancePattern(tokens, positions, character);
      if (positions === null || positions.size === 0) return false;
    }
    return (
      epsilonClosure(tokens, positions, checkpoint)?.has(tokens.length) ?? false
    );
  };
}

export function patternMatchesPathOrDescendant(
  pattern: string,
  relative: string,
): boolean {
  const tokens = patternTokens(pattern);
  const consume = (value: string): Set<number> | null => {
    let positions = epsilonClosure(tokens, new Set([0]));
    if (positions === null) return null;
    for (const character of value) {
      positions = advancePattern(tokens, positions, character);
      if (positions === null || positions.size === 0) return null;
    }
    return positions;
  };
  if (consume(relative)?.has(tokens.length)) return true;
  const initial = consume(`${relative}/`);
  if (initial === null) return false;
  const literalCharacters = tokens
    .filter(
      (token): token is { kind: "literal"; value: string } =>
        token.kind === "literal" && token.value !== "/",
    )
    .map((token) => token.value);
  const characters = [...new Set(["/", "x", ...literalCharacters])];
  const queue = [initial];
  const seen = new Set<string>();
  while (queue.length > 0) {
    if (seen.size >= 4096) return true;
    const positions = queue.shift()!;
    const key = [...positions].sort((left, right) => left - right).join(",");
    if (seen.has(key)) continue;
    seen.add(key);
    if (positions.has(tokens.length)) return true;
    for (const character of characters) {
      const next = advancePattern(tokens, positions, character);
      if (next && next.size > 0) queue.push(next);
    }
  }
  return false;
}
