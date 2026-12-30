import { constants as fsConstants, promises as fs } from "node:fs";
import { createHash } from "node:crypto";
import { spawn } from "node:child_process";
import path from "node:path";

import {
  hasComparableFileObject,
  sameFileObject,
  type FileObjectIdentity,
} from "../../engine/file-identity.js";
import { sha256 } from "../../util.js";
import type {
  WorkflowContentSnapshotLimits,
  WorkflowContentSnapshotOmission,
  WorkflowGitSnapshotEvidence,
  WorkflowGitSnapshotMetadata,
  WorkflowGitSnapshotSelectionStream,
  WorkflowPhysicalSnapshotSelectionStream,
} from "../../types.js";

export const WORKFLOW_CONTENT_SNAPSHOT_HASH_TAG =
  "workflow-content-snapshot.v1";

export const WORKFLOW_CONTENT_SNAPSHOT_POLICY_HASH_TAG =
  "workflow-content-snapshot-policy.v1";

export const MAX_SNAPSHOT_PATH_BYTES = 64 * 1024;

export const MAX_SELECTION_BYTES = 8 * 1024 * 1024;

export const MAX_SNAPSHOT_FILE_BYTES = 256 * 1024 * 1024;

export const MAX_SNAPSHOT_TOTAL_BYTES = 1024 * 1024 * 1024;

export const MAX_SNAPSHOT_MANIFEST_BYTES = 16 * 1024 * 1024;

export const MAX_SNAPSHOT_VISITED_NODES = 1_000_000;

export const MAX_SNAPSHOT_DURATION_MS = 24 * 60 * 60 * 1000;

export const MAX_SNAPSHOT_OMISSION_ENTRIES = 10_000;

export const MIN_SNAPSHOT_OMISSION_ENTRIES = 2;

export const MAX_GIT_OUTPUT_BYTES = 8 * 1024 * 1024;

export const MAX_GIT_DIAGNOSTICS = 16;

export const MAX_GIT_DIAGNOSTIC_BYTES = 256;

export const HASH_PATTERN = /^[a-f0-9]{64}$/u;

export const GIT_OBJECT_HASH_PATTERN = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/u;

export const ISO_TIMESTAMP_PATTERN =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/u;

export const SNAPSHOT_POLICY_KEYS = new Set([
  "schemaVersion",
  "provider",
  "fallback",
  "include",
  "exclude",
  "limits",
  "hash",
]);

export const SNAPSHOT_LIMIT_KEYS = new Set([
  "maxFiles",
  "maxFileBytes",
  "maxTotalBytes",
  "maxManifestBytes",
  "maxVisitedNodes",
  "maxDurationMs",
  "maxOmissionEntries",
]);

export const SNAPSHOT_MANIFEST_KEYS = new Set([
  "schemaVersion",
  "kind",
  "origin",
  "capture",
  "createdAt",
  "complete",
  "policy",
  "limits",
  "entries",
  "omitted",
  "omittedCount",
  "omissionOverflow",
]);

export const SNAPSHOT_CAPTURE_KEYS = new Set([
  "provider",
  "requestedProvider",
  "fallback",
  "physicalSelection",
  "gitSelection",
  "gitEvidence",
]);

export const SNAPSHOT_SELECTION_KEYS = new Set([
  "schemaVersion",
  "status",
  "before",
  "after",
]);

export const SNAPSHOT_SELECTION_STREAM_KEYS = new Set([
  "hash",
  "visitedNodeCount",
  "recordCount",
  "storedRecordCount",
  "encodedBytes",
  "overflow",
  "unstable",
]);

export const SNAPSHOT_GIT_SELECTION_STREAM_KEYS = new Set([
  ...SNAPSHOT_SELECTION_STREAM_KEYS,
  "indexHash",
  "workingTreeHash",
  "outputBytes",
  "durationMs",
]);

export const SNAPSHOT_GIT_EVIDENCE_KEYS = new Set([
  "schemaVersion",
  "status",
  "before",
  "after",
  "diagnostics",
]);

export const SNAPSHOT_GIT_METADATA_KEYS = new Set([
  "head",
  "index",
  "workingTree",
]);

export const SNAPSHOT_FALLBACK_KEYS = new Set(["from", "to", "reason"]);

export const SNAPSHOT_ENTRY_KEYS = new Set(["path", "hash", "size", "type"]);

export const SNAPSHOT_OMISSION_KEYS = new Set([
  "path",
  "size",
  "type",
  "reason",
]);

export const SNAPSHOT_OVERFLOW_KEYS = new Set(["ref", "hash", "count"]);

export const PHYSICAL_PROVIDER = "physical-tree" as const;

export const GIT_PROVIDER = "git" as const;

export const DEFAULT_PROTECTED_SNAPSHOT_ROOTS = [".badger"] as const;

export const INTEGRITY_OMISSION_REASONS = new Set([
  "physical-enumeration-limit",
  "physical-selection-changed",
  "git-enumeration-limit",
  "git-selection-changed",
]);

export interface SnapshotExecution {
  deadlineAt: number;
  expired: boolean;
}

export interface PhysicalSelectionRecord {
  path: string;
  type: "file" | "directory" | "symlink" | "other";
  missing?: boolean;
}

export interface PhysicalSelectionResult {
  records: PhysicalSelectionRecord[];
  evidence: WorkflowPhysicalSnapshotSelectionStream;
  omissions: WorkflowContentSnapshotOmission[];
  gitStream?: WorkflowGitSnapshotSelectionStream;
  gitMetadata?: WorkflowGitSnapshotMetadata;
  gitStatus?: WorkflowGitSnapshotEvidence["status"];
  gitDiagnostics?: string[];
}

export interface GitCommandResult {
  status: "ok" | "error" | "overflow" | "duration";
  stdout: Buffer;
  stderr: Buffer;
  outputBytes: number;
  durationMs: number;
  code: number | null;
  errorCode: string | null;
}

export interface GitMetadataResult {
  metadata: WorkflowGitSnapshotMetadata;
  nestedRepositoryPaths: string[];
}

export class GitProviderFailure extends Error {
  readonly status: WorkflowGitSnapshotEvidence["status"];

  constructor(status: WorkflowGitSnapshotEvidence["status"], message: string) {
    super(message);
    this.name = "GitProviderFailure";
    this.status = status;
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function assertKnownFields(
  value: Record<string, unknown>,
  keys: ReadonlySet<string>,
  label: string,
): void {
  const unknown = Object.keys(value).find((key) => !keys.has(key));
  if (unknown) throw new Error(`Invalid ${label}: unknown field ${unknown}`);
}

export function sameSelectionStream(
  left: WorkflowPhysicalSnapshotSelectionStream,
  right: WorkflowPhysicalSnapshotSelectionStream,
): boolean {
  return (
    left.hash === right.hash &&
    left.visitedNodeCount === right.visitedNodeCount &&
    left.recordCount === right.recordCount &&
    left.storedRecordCount === right.storedRecordCount &&
    left.encodedBytes === right.encodedBytes &&
    left.overflow === right.overflow &&
    left.unstable === right.unstable
  );
}

export function sameGitSelectionStream(
  left: WorkflowGitSnapshotSelectionStream,
  right: WorkflowGitSnapshotSelectionStream,
): boolean {
  return (
    sameSelectionStream(left, right) &&
    left.indexHash === right.indexHash &&
    left.workingTreeHash === right.workingTreeHash
  );
}

export function createExecution(
  limits: WorkflowContentSnapshotLimits,
): SnapshotExecution {
  return { deadlineAt: Date.now() + limits.maxDurationMs, expired: false };
}

export function hasExecutionBudget(execution: SnapshotExecution): boolean {
  if (execution.expired) return false;
  if (Date.now() < execution.deadlineAt) return true;
  execution.expired = true;
  return false;
}

export function boundedGitDiagnostic(
  command: string,
  result: GitCommandResult,
): string {
  if (result.status === "duration")
    return `${command} exceeded its duration bound`;
  if (result.status === "overflow")
    return `${command} exceeded its output bound`;
  if (result.errorCode === "ENOENT") return "git executable is unavailable";
  if (result.code === null) return `${command} did not finish`;
  return `${command} failed with exit code ${result.code}`;
}

export function gitFailureStatus(
  result: GitCommandResult,
  command: string,
): WorkflowGitSnapshotEvidence["status"] {
  if (result.errorCode === "ENOENT") return "unavailable";
  if (command === "repository" && result.code === 128) {
    return "unavailable";
  }
  if (result.status === "duration" || result.status === "overflow") {
    return "error";
  }
  return command === "repository" ? "unavailable" : "error";
}

export async function runGitCommand(
  root: string,
  args: readonly string[],
  execution: SnapshotExecution,
  maxOutputBytes = MAX_GIT_OUTPUT_BYTES,
): Promise<GitCommandResult> {
  if (!hasExecutionBudget(execution)) {
    return {
      status: "duration",
      stdout: Buffer.alloc(0),
      stderr: Buffer.alloc(0),
      outputBytes: 0,
      durationMs: 0,
      code: null,
      errorCode: "ETIMEDOUT",
    };
  }
  const startedAt = Date.now();
  return new Promise((resolve) => {
    const child = spawn("git", ["-C", root, ...args], {
      stdio: ["ignore", "pipe", "pipe"],
      windowsHide: true,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    let outputBytes = 0;
    let overflow = false;
    let duration = false;
    let errorCode: string | null = null;
    let settled = false;
    const remaining = Math.max(1, execution.deadlineAt - startedAt);
    const timer = setTimeout(() => {
      duration = true;
      child.kill();
    }, remaining);
    const append = (chunks: Buffer[], chunk: Buffer): void => {
      if (settled) return;
      const nextBytes = Math.min(maxOutputBytes, outputBytes + chunk.length);
      const remainingBytes = Math.max(0, maxOutputBytes - outputBytes);
      if (remainingBytes > 0) {
        chunks.push(chunk.subarray(0, remainingBytes));
      }
      outputBytes = nextBytes;
      if (chunk.length > remainingBytes) {
        overflow = true;
        child.kill();
      }
    };
    child.stdout.on("data", (chunk: Buffer) => append(stdout, chunk));
    child.stderr.on("data", (chunk: Buffer) => append(stderr, chunk));
    child.once("error", (error: NodeJS.ErrnoException) => {
      errorCode = error.code ?? "UNKNOWN";
    });
    child.once("close", (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      const budgetExpired = !hasExecutionBudget(execution);
      const status = duration
        ? "duration"
        : budgetExpired
          ? "duration"
          : overflow
            ? "overflow"
            : code === 0
              ? "ok"
              : "error";
      if (status === "duration") execution.expired = true;
      resolve({
        status,
        stdout: Buffer.concat(stdout),
        stderr: Buffer.concat(stderr),
        outputBytes,
        durationMs: Math.max(0, Date.now() - startedAt),
        code,
        errorCode,
      });
    });
  });
}

export function decodeGitPaths(output: Buffer): string[] {
  if (output.length === 0) return [];
  const decoder = new TextDecoder("utf-8", { fatal: true });
  const paths: string[] = [];
  let start = 0;
  for (let index = 0; index < output.length; index += 1) {
    if (output[index] !== 0) continue;
    const raw = decoder.decode(output.subarray(start, index));
    if (raw.length === 0) throw new Error("Git returned an empty path");
    paths.push(raw);
    start = index + 1;
  }
  if (start !== output.length)
    throw new Error("Git returned an unterminated path");
  return paths;
}

function gitSelectionHash(records: readonly PhysicalSelectionRecord[]): string {
  const canonical = records
    .map((record) => `${record.type}\u0000${record.path}`)
    .sort((left, right) => left.localeCompare(right, "en"))
    .join("\n");
  return sha256(`workflow-git-selection.v1\n${canonical}`);
}

export function gitSelectionStream(
  records: readonly PhysicalSelectionRecord[],
  metadata: WorkflowGitSnapshotMetadata,
  limits: WorkflowContentSnapshotLimits,
  visitedNodeCount: number,
  encodedBytes: number,
  outputBytes: number,
  durationMs: number,
  overflow: boolean,
  unstable: boolean,
): WorkflowGitSnapshotSelectionStream {
  return {
    hash: overflow
      ? sha256(
          `workflow-git-selection-incomplete.v1\n${JSON.stringify({
            maxVisitedNodes: limits.maxVisitedNodes,
            maxSelectionBytes: MAX_SELECTION_BYTES,
            maxOutputBytes: MAX_GIT_OUTPUT_BYTES,
          })}`,
        )
      : gitSelectionHash(records),
    indexHash: metadata.index,
    workingTreeHash: metadata.workingTree,
    visitedNodeCount: Math.min(
      visitedNodeCount,
      limits.maxVisitedNodes,
      MAX_SNAPSHOT_VISITED_NODES,
    ),
    recordCount: records.length,
    storedRecordCount: overflow ? 0 : records.length,
    encodedBytes,
    outputBytes,
    durationMs: Math.min(durationMs, limits.maxDurationMs),
    overflow,
    unstable,
  };
}

function gitMetadataHash(output: Buffer): string {
  return sha256(`workflow-git-metadata.v1\n${output.toString("base64")}`);
}

export function emptyGitMetadata(): WorkflowGitSnapshotMetadata {
  return { head: null, index: null, workingTree: null };
}

export async function gitMetadata(
  root: { lexical: string; real: string },
  repositoryRelative: string,
  execution: SnapshotExecution,
): Promise<GitMetadataResult> {
  const head = await runGitCommand(
    root.lexical,
    ["rev-parse", "--verify", "HEAD"],
    execution,
  );
  const metadata = emptyGitMetadata();
  if (head.status === "ok") {
    const value = head.stdout.toString("utf8").trim();
    if (!GIT_OBJECT_HASH_PATTERN.test(value)) {
      throw new GitProviderFailure(
        "error",
        "Git returned an invalid HEAD identity",
      );
    }
    metadata.head = value;
  } else if (head.code !== 128) {
    throw new GitProviderFailure(
      gitFailureStatus(head, "head"),
      boundedGitDiagnostic("Git HEAD lookup", head),
    );
  }
  const index = await runGitCommand(
    root.lexical,
    ["ls-files", "--stage", "-z", "--", repositoryRelative],
    execution,
  );
  if (index.status !== "ok") {
    throw new GitProviderFailure(
      gitFailureStatus(index, "index"),
      boundedGitDiagnostic("Git index lookup", index),
    );
  }
  metadata.index = gitMetadataHash(index.stdout);
  const nestedRepositoryPaths: string[] = [];
  try {
    const decoder = new TextDecoder("utf-8", { fatal: true });
    let start = 0;
    for (let position = 0; position < index.stdout.length; position += 1) {
      if (index.stdout[position] !== 0) continue;
      const record = decoder.decode(index.stdout.subarray(start, position));
      const separator = record.indexOf("\t");
      if (separator > 0 && record.startsWith("160000 ")) {
        const nestedPath = record.slice(separator + 1);
        if (nestedPath.length > 0) nestedRepositoryPaths.push(nestedPath);
      }
      start = position + 1;
    }
    if (start !== index.stdout.length) {
      throw new Error("Git index output is unterminated");
    }
  } catch (error) {
    throw new GitProviderFailure("error", "Git index output is invalid");
  }
  const workingTree = await runGitCommand(
    root.lexical,
    [
      "status",
      "--porcelain=v2",
      "--untracked-files=all",
      "-z",
      "--",
      repositoryRelative,
    ],
    execution,
  );
  if (workingTree.status !== "ok") {
    throw new GitProviderFailure(
      gitFailureStatus(workingTree, "working-tree"),
      boundedGitDiagnostic("Git working-tree lookup", workingTree),
    );
  }
  metadata.workingTree = gitMetadataHash(workingTree.stdout);
  return { metadata, nestedRepositoryPaths };
}

export async function hasNestedGitBoundary(
  root: string,
  relative: string,
): Promise<boolean> {
  const segments = relative === "." ? [] : relative.split("/");
  let cursor = root;
  for (let index = 0; index < segments.length; index += 1) {
    cursor = path.join(cursor, segments[index]!);
    let stat: import("node:fs").Stats;
    try {
      stat = await fs.lstat(cursor);
    } catch (error) {
      if (isMissing(error)) return false;
      throw error;
    }
    if (!stat.isDirectory()) continue;
    try {
      await fs.lstat(path.join(cursor, ".git"));
      return true;
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
  }
  return false;
}

function fileIdentity(stat: import("node:fs").Stats): FileObjectIdentity {
  return { dev: stat.dev, ino: stat.ino, birthtime: stat.birthtimeMs };
}

export function sameStat(
  left: import("node:fs").Stats,
  right: import("node:fs").Stats,
): boolean {
  const leftIdentity = fileIdentity(left);
  const rightIdentity = fileIdentity(right);
  const sameObject = hasComparableFileObject(leftIdentity, rightIdentity)
    ? sameFileObject(leftIdentity, rightIdentity)
    : sameFileObject(leftIdentity, rightIdentity) &&
      left.birthtimeMs === right.birthtimeMs &&
      left.ctimeMs === right.ctimeMs &&
      left.size === right.size;
  return (
    sameObject &&
    left.size === right.size &&
    left.mtimeMs === right.mtimeMs &&
    left.ctimeMs === right.ctimeMs
  );
}

export function isUnreadable(error: unknown): boolean {
  return ["EACCES", "EPERM"].includes(
    (error as NodeJS.ErrnoException | undefined)?.code ?? "",
  );
}

export function isMissing(error: unknown): boolean {
  return ["ENOENT", "ENOTDIR"].includes(
    (error as NodeJS.ErrnoException | undefined)?.code ?? "",
  );
}

function selectionHash(records: readonly PhysicalSelectionRecord[]): string {
  const canonical = records
    .map((record) => `${record.type}\u0000${record.path}`)
    .sort((left, right) => left.localeCompare(right, "en"))
    .join("\n");
  return sha256(`workflow-physical-selection.v1\n${canonical}`);
}

export function selectionEvidence(
  records: readonly PhysicalSelectionRecord[],
  visitedNodeCount: number,
  encodedBytes: number,
  overflow: boolean,
  unstable: boolean,
  limits: WorkflowContentSnapshotLimits,
): WorkflowPhysicalSnapshotSelectionStream {
  return {
    hash: overflow
      ? sha256(
          `workflow-physical-selection-incomplete.v1\n${JSON.stringify({
            maxVisitedNodes: limits.maxVisitedNodes,
            maxSelectionBytes: MAX_SELECTION_BYTES,
          })}`,
        )
      : selectionHash(records),
    visitedNodeCount: Math.min(visitedNodeCount, limits.maxVisitedNodes),
    recordCount: records.length,
    storedRecordCount: overflow ? 0 : records.length,
    encodedBytes,
    overflow,
    unstable,
  };
}

export async function hashFileBounded(
  target: string,
  before: import("node:fs").Stats,
  limits: WorkflowContentSnapshotLimits,
  execution: SnapshotExecution,
): Promise<
  | {
      status: "complete";
      hash: string;
      stat: import("node:fs").Stats;
      realPath: string;
    }
  | { status: "changed" | "duration" | "unreadable" }
> {
  if (!hasExecutionBudget(execution)) return { status: "duration" };
  const flags =
    process.platform === "win32"
      ? fsConstants.O_RDONLY
      : fsConstants.O_RDONLY | fsConstants.O_NOFOLLOW | fsConstants.O_NONBLOCK;
  let handle: Awaited<ReturnType<typeof fs.open>>;
  try {
    handle = await fs.open(target, flags);
  } catch (error) {
    if (!hasExecutionBudget(execution)) return { status: "duration" };
    if ((error as NodeJS.ErrnoException).code === "ELOOP")
      return { status: "changed" };
    if (isUnreadable(error)) return { status: "unreadable" };
    if (isMissing(error)) return { status: "changed" };
    throw error;
  }
  try {
    const opened = await handle.stat();
    if (!hasExecutionBudget(execution)) return { status: "duration" };
    const openedRealPath = await fs.realpath(target);
    if (!hasExecutionBudget(execution)) return { status: "duration" };
    if (!opened.isFile() || !sameStat(before, opened))
      return { status: "changed" };
    const digest = createHash("sha256");
    const buffer = Buffer.allocUnsafe(
      Math.min(64 * 1024, limits.maxFileBytes + 1),
    );
    let bytes = 0;
    while (true) {
      if (!hasExecutionBudget(execution)) return { status: "duration" };
      const remaining = limits.maxFileBytes + 1 - bytes;
      if (remaining < 1) return { status: "changed" };
      const result = await handle.read(
        buffer,
        0,
        Math.min(buffer.length, remaining),
        null,
      );
      if (!hasExecutionBudget(execution)) return { status: "duration" };
      if (result.bytesRead === 0) break;
      bytes += result.bytesRead;
      if (bytes > limits.maxFileBytes) return { status: "changed" };
      digest.update(buffer.subarray(0, result.bytesRead));
    }
    const finalHandle = await handle.stat();
    const finalPath = await fs.lstat(target);
    const finalRealPath = await fs.realpath(target);
    if (!hasExecutionBudget(execution)) return { status: "duration" };
    if (
      !finalHandle.isFile() ||
      !finalPath.isFile() ||
      !sameStat(opened, finalHandle) ||
      !sameStat(before, finalPath) ||
      finalRealPath !== openedRealPath ||
      bytes !== before.size
    ) {
      return { status: "changed" };
    }
    return {
      status: "complete",
      hash: digest.digest("hex"),
      stat: finalPath,
      realPath: finalRealPath,
    };
  } catch (error) {
    if (!hasExecutionBudget(execution)) return { status: "duration" };
    if (isUnreadable(error)) return { status: "unreadable" };
    if (isMissing(error)) return { status: "changed" };
    throw error;
  } finally {
    await handle.close();
  }
}

export function snapshotIdentityOmissionKey(
  value: WorkflowContentSnapshotOmission,
): string {
  return `${value.path}\u0000${value.type}\u0000${value.reason}\u0000${value.size ?? ""}`;
}

export function snapshotOmissionSortKey(
  value: WorkflowContentSnapshotOmission,
): string {
  return `${value.path}\u0000${value.reason}\u0000${value.type}\u0000${value.size ?? ""}`;
}

export function gitEvidenceStatus(
  before: WorkflowGitSnapshotEvidence["status"] | undefined,
  after: WorkflowGitSnapshotEvidence["status"] | undefined,
): WorkflowGitSnapshotEvidence["status"] {
  if (before === "available" && after === "available") return "available";
  if (before === "nested-repository" || after === "nested-repository") {
    return "nested-repository";
  }
  if (before === "unavailable" || after === "unavailable") {
    return "unavailable";
  }
  return "error";
}
