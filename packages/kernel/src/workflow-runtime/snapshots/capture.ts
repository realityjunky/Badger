import { promises as fs } from "node:fs";
import path from "node:path";

import type { EngineRunMutationOverlay } from "../../engine/protected-run-file.js";
import {
  snapshotStorageFailedFinding,
  snapshotUnsafeScopeFinding,
} from "../findings.js";
import { sha256, stableValue } from "../../util.js";
import type {
  WorkflowContentSnapshotEntry,
  WorkflowContentSnapshotFallback,
  WorkflowContentSnapshotManifest,
  WorkflowContentSnapshotOmission,
  WorkflowContentSnapshotPolicy,
  WorkflowContentSnapshotProvider,
  WorkflowContentSnapshotReference,
  WorkflowGitSnapshotEvidence,
} from "../../types.js";

import {
  canonicalJson,
  isGitMetadataPath,
  isInside,
  portableRelative,
  relativeGitPath,
  relativePath,
} from "./paths.js";
import {
  ProtectedSnapshotRoot,
  ResolvedSnapshotPolicy,
  WORKFLOW_CONTENT_SNAPSHOT_DIRECTORY,
  WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
  WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION,
  WorkflowContentSnapshotError,
  emptyGitSelectionStream,
  excludesDirectory,
  gitFailureEvidence,
  gitFailureOmissionReason,
  gitFailureSelectionResult,
  gitPathMayBeSelected,
  gitSelectionEvidence,
  isIncluded,
  isScopePath,
  literalSnapshotIncludePaths,
  physicalSelectionEvidence,
  resolveProtectedRoots,
  resolveRoot,
  resolveSnapshotPolicy,
  scopeOverlapsProtectedRoot,
} from "./policy.js";
import type { WorkflowContentSnapshotPolicyInput } from "./policy.js";
import {
  DEFAULT_PROTECTED_SNAPSHOT_ROOTS,
  GIT_PROVIDER,
  GitCommandResult,
  GitMetadataResult,
  GitProviderFailure,
  INTEGRITY_OMISSION_REASONS,
  MAX_GIT_DIAGNOSTICS,
  MAX_GIT_OUTPUT_BYTES,
  MAX_SELECTION_BYTES,
  MAX_SNAPSHOT_PATH_BYTES,
  PHYSICAL_PROVIDER,
  PhysicalSelectionRecord,
  PhysicalSelectionResult,
  SnapshotExecution,
  boundedGitDiagnostic,
  createExecution,
  decodeGitPaths,
  emptyGitMetadata,
  gitEvidenceStatus,
  gitFailureStatus,
  gitMetadata,
  gitSelectionStream,
  hasExecutionBudget,
  hasNestedGitBoundary,
  hashFileBounded,
  isMissing,
  isUnreadable,
  runGitCommand,
  sameStat,
  selectionEvidence,
  snapshotIdentityOmissionKey,
  snapshotOmissionSortKey,
} from "./shared.js";
import {
  hashWorkflowContentSnapshot,
  parseWorkflowContentSnapshotManifest,
  referenceFor,
} from "./verify.js";

interface CapturedFile {
  path: string;
  target: string;
  realPath: string;
  stat: import("node:fs").Stats;
}

export interface WorkflowContentSnapshotHooks {
  afterInitialSelection?: () => void | Promise<void>;
  afterNode?: (relative: string) => void | Promise<void>;
  beforeFileRead?: (relative: string) => void | Promise<void>;
  afterFileRead?: (relative: string) => void | Promise<void>;
}

export interface CaptureWorkflowContentSnapshotOptions {
  root: string;
  policy: WorkflowContentSnapshotPolicy | WorkflowContentSnapshotPolicyInput;
  protectedRoots?: readonly string[];
  now?: Date;
  hooks?: WorkflowContentSnapshotHooks;
}

export interface StageWorkflowContentSnapshotOptions {
  runRoot: string;
  manifest: WorkflowContentSnapshotManifest;
  transition: EngineRunMutationOverlay;
}

async function repositoryRelativeRoot(
  root: { lexical: string; real: string },
  execution: SnapshotExecution,
): Promise<string> {
  const result = await runGitCommand(
    root.lexical,
    ["rev-parse", "--is-inside-work-tree"],
    execution,
  );
  if (
    result.status !== "ok" ||
    result.stdout.toString("utf8").trim() !== "true"
  ) {
    throw new GitProviderFailure(
      gitFailureStatus(result, "repository"),
      boundedGitDiagnostic("Git repository lookup", result),
    );
  }
  const topLevel = await runGitCommand(
    root.lexical,
    ["rev-parse", "--show-toplevel"],
    execution,
  );
  if (topLevel.status !== "ok") {
    throw new GitProviderFailure(
      gitFailureStatus(topLevel, "repository"),
      boundedGitDiagnostic("Git root lookup", topLevel),
    );
  }
  const repositoryRoot = topLevel.stdout.toString("utf8").trim();
  let repositoryRealPath: string;
  try {
    repositoryRealPath = await fs.realpath(repositoryRoot);
  } catch (error) {
    throw new GitProviderFailure(
      "unavailable",
      "Git repository root is unavailable",
    );
  }
  if (!isInside(repositoryRealPath, root.real)) {
    throw new GitProviderFailure(
      "error",
      "Git repository root does not contain the snapshot root",
    );
  }
  const relative = portableRelative(repositoryRealPath, root.real);
  return relative || ".";
}

async function enumeratePhysicalTree(options: {
  root: { lexical: string; real: string };
  policy: ResolvedSnapshotPolicy;
  protectedRoots: readonly ProtectedSnapshotRoot[];
  execution: SnapshotExecution;
  hooks?: WorkflowContentSnapshotHooks;
}): Promise<PhysicalSelectionResult> {
  const records: PhysicalSelectionRecord[] = [];
  const omissions: WorkflowContentSnapshotOmission[] = [];
  let visitedNodeCount = 0;
  let encodedBytes = 0;
  let overflow = false;
  let unstable = false;
  let stopped = false;

  const addRecord = (record: PhysicalSelectionRecord): void => {
    const encoded = Buffer.byteLength(
      `${record.type}\u0000${record.path}`,
      "utf8",
    );
    if (
      Buffer.byteLength(record.path, "utf8") > MAX_SNAPSHOT_PATH_BYTES ||
      encodedBytes + encoded > MAX_SELECTION_BYTES
    ) {
      overflow = true;
      stopped = true;
      return;
    }
    records.push(record);
    encodedBytes += encoded;
  };

  const visit = async (
    directory: string,
    relativeDirectory: string,
    expected?: {
      stat: import("node:fs").Stats;
      realPath: string;
    },
  ): Promise<void> => {
    if (stopped || !hasExecutionBudget(options.execution)) return;
    if (expected) {
      let current: import("node:fs").Stats;
      let currentRealPath: string;
      try {
        current = await fs.lstat(directory);
        currentRealPath = await fs.realpath(directory);
      } catch (error) {
        if (!hasExecutionBudget(options.execution)) return;
        if (!isUnreadable(error) && !isMissing(error)) throw error;
        unstable ||= isMissing(error);
        omissions.push({
          path: relativeDirectory || ".",
          size: null,
          type: "directory",
          reason: isUnreadable(error) ? "unreadable" : "changed-during-read",
        });
        return;
      }
      if (!isInside(options.root.real, currentRealPath)) {
        throw new WorkflowContentSnapshotError(
          snapshotUnsafeScopeFinding(
            "Workflow content snapshot directory escapes its declared root",
          ),
        );
      }
      if (
        current.isSymbolicLink() ||
        !current.isDirectory() ||
        currentRealPath !== expected.realPath ||
        !sameStat(expected.stat, current)
      ) {
        unstable = true;
        omissions.push({
          path: relativeDirectory || ".",
          size: null,
          type: "directory",
          reason: "changed-during-read",
        });
        return;
      }
    }
    let handle: Awaited<ReturnType<typeof fs.opendir>>;
    try {
      handle = await fs.opendir(directory);
    } catch (error) {
      if (!hasExecutionBudget(options.execution)) return;
      if (!isUnreadable(error) && !isMissing(error)) throw error;
      unstable ||= isMissing(error);
      omissions.push({
        path: relativeDirectory || ".",
        size: null,
        type: "directory",
        reason: isUnreadable(error) ? "unreadable" : "changed-during-read",
      });
      return;
    }
    const children: Array<{
      target: string;
      relative: string;
      stat: import("node:fs").Stats;
      type: PhysicalSelectionRecord["type"];
      realPath: string;
    }> = [];
    try {
      while (!stopped && hasExecutionBudget(options.execution)) {
        let child: import("node:fs").Dirent | null;
        try {
          child = await handle.read();
        } catch (error) {
          if (!hasExecutionBudget(options.execution)) break;
          if (!isUnreadable(error) && !isMissing(error)) throw error;
          unstable ||= isMissing(error);
          omissions.push({
            path: relativeDirectory || ".",
            size: null,
            type: "directory",
            reason: isUnreadable(error) ? "unreadable" : "changed-during-read",
          });
          break;
        }
        if (!hasExecutionBudget(options.execution) || child === null) break;
        visitedNodeCount += 1;
        if (visitedNodeCount > options.policy.policy.limits.maxVisitedNodes) {
          overflow = true;
          stopped = true;
          break;
        }
        const target = path.join(directory, child.name);
        const relative = portableRelative(options.root.lexical, target);
        if (
          !relative ||
          relative.startsWith("..") ||
          relative.includes("/../")
        ) {
          throw new WorkflowContentSnapshotError(
            snapshotUnsafeScopeFinding(
              "Workflow content snapshot discovered an unsafe path",
            ),
          );
        }
        if (
          options.protectedRoots.some((protectedRoot) =>
            isScopePath(protectedRoot, target),
          )
        ) {
          continue;
        }
        if (child.name === ".git") continue;
        if (
          child.isDirectory() &&
          excludesDirectory(options.policy, relative)
        ) {
          continue;
        }
        let stat: import("node:fs").Stats;
        try {
          stat = await fs.lstat(target);
        } catch (error) {
          if (!hasExecutionBudget(options.execution)) break;
          if (!isUnreadable(error) && !isMissing(error)) throw error;
          unstable ||= isMissing(error);
          if (isIncluded(options.policy, relative, options.execution)) {
            addRecord({ path: relative, type: "other" });
            omissions.push({
              path: relative,
              size: null,
              type: "other",
              reason: isUnreadable(error)
                ? "unreadable"
                : "changed-during-read",
            });
          }
          await options.hooks?.afterNode?.(relative);
          continue;
        }
        const type: PhysicalSelectionRecord["type"] = stat.isDirectory()
          ? "directory"
          : stat.isSymbolicLink()
            ? "symlink"
            : stat.isFile()
              ? "file"
              : "other";
        let realDirectory = "";
        if (type === "directory") {
          try {
            realDirectory = await fs.realpath(target);
          } catch (error) {
            if (!hasExecutionBudget(options.execution)) break;
            if (!isUnreadable(error) && !isMissing(error)) throw error;
            unstable ||= isMissing(error);
            addRecord({ path: relative, type });
            omissions.push({
              path: relative,
              size: null,
              type: "directory",
              reason: isUnreadable(error)
                ? "unreadable"
                : "changed-during-read",
            });
            await options.hooks?.afterNode?.(relative);
            continue;
          }
          if (
            !isInside(options.root.real, realDirectory) ||
            options.protectedRoots.some(
              (protectedRoot) =>
                protectedRoot.realPath !== null &&
                isInside(protectedRoot.realPath, realDirectory),
            )
          ) {
            throw new WorkflowContentSnapshotError(
              snapshotUnsafeScopeFinding(
                "Workflow content snapshot directory escapes its declared root",
              ),
            );
          }
          addRecord({ path: relative, type });
        } else if (isIncluded(options.policy, relative, options.execution)) {
          addRecord({ path: relative, type });
        }
        if (!stopped) {
          children.push({
            target,
            relative,
            stat,
            type,
            realPath: realDirectory,
          });
          await options.hooks?.afterNode?.(relative);
        }
      }
    } finally {
      await handle.close().catch((error) => {
        if ((error as NodeJS.ErrnoException).code !== "ERR_DIR_CLOSED")
          throw error;
      });
    }
    if (stopped || !hasExecutionBudget(options.execution)) return;
    children.sort((left, right) =>
      left.relative.localeCompare(right.relative, "en"),
    );
    for (const child of children) {
      if (stopped || !hasExecutionBudget(options.execution)) return;
      if (child.type !== "directory") continue;
      if (excludesDirectory(options.policy, child.relative)) continue;
      await visit(child.target, child.relative, {
        stat: child.stat,
        realPath: child.realPath,
      });
    }
  };

  await visit(options.root.lexical, "");
  if (options.execution.expired) overflow = true;
  const evidence = selectionEvidence(
    records,
    visitedNodeCount,
    encodedBytes,
    overflow,
    unstable,
    options.policy.policy.limits,
  );
  return { records, evidence, omissions };
}

async function enumerateGitTree(options: {
  root: { lexical: string; real: string };
  policy: ResolvedSnapshotPolicy;
  protectedRoots: readonly ProtectedSnapshotRoot[];
  execution: SnapshotExecution;
  hooks?: WorkflowContentSnapshotHooks;
}): Promise<PhysicalSelectionResult> {
  const repositoryRelative = await repositoryRelativeRoot(
    options.root,
    options.execution,
  );
  const metadataResult = await gitMetadata(
    options.root,
    repositoryRelative,
    options.execution,
  );
  const metadata = metadataResult.metadata;
  for (const nestedRepositoryPath of metadataResult.nestedRepositoryPaths) {
    const relative = relativeGitPath(repositoryRelative, nestedRepositoryPath);
    if (relative === null || relative === ".") continue;
    try {
      relativePath(relative, "Git nested repository path");
    } catch (error) {
      throw new GitProviderFailure(
        "error",
        "Git returned an unsafe nested repository path",
      );
    }
    const target = path.resolve(options.root.lexical, ...relative.split("/"));
    if (
      options.protectedRoots.some((protectedRoot) =>
        isScopePath(protectedRoot, target),
      )
    ) {
      continue;
    }
    if (gitPathMayBeSelected(options.policy, relative)) {
      throw new GitProviderFailure(
        "nested-repository",
        "Git snapshot scope reaches a nested repository boundary",
      );
    }
  }
  const result = await runGitCommand(
    options.root.lexical,
    [
      "ls-files",
      "--cached",
      "--others",
      "--exclude-standard",
      "--full-name",
      "--deduplicate",
      "-z",
      "--",
      repositoryRelative === "." ? "." : `${repositoryRelative}/`,
    ],
    options.execution,
  );
  const diagnostics: string[] = [];
  if (result.status !== "ok") {
    if (result.status === "error") {
      throw new GitProviderFailure(
        gitFailureStatus(result, "selection"),
        boundedGitDiagnostic("Git selection", result),
      );
    }
    diagnostics.push(boundedGitDiagnostic("Git selection", result));
    const stream = gitSelectionStream(
      [],
      metadata,
      options.policy.policy.limits,
      0,
      0,
      result.outputBytes,
      result.durationMs,
      true,
      result.status === "duration",
    );
    return {
      records: [],
      evidence: selectionEvidence(
        [],
        0,
        0,
        true,
        result.status === "duration",
        options.policy.policy.limits,
      ),
      omissions: [],
      gitStream: stream,
      gitMetadata: metadata,
      gitStatus: "error",
      gitDiagnostics: diagnostics,
    };
  }
  const stagedDeleted = await runGitCommand(
    options.root.lexical,
    [
      "diff",
      "--cached",
      "--name-only",
      "--diff-filter=D",
      "-z",
      "--",
      repositoryRelative === "." ? "." : `${repositoryRelative}/`,
    ],
    options.execution,
  );
  if (stagedDeleted.status !== "ok") {
    if (stagedDeleted.status === "error") {
      throw new GitProviderFailure(
        gitFailureStatus(stagedDeleted, "staged-deletion"),
        boundedGitDiagnostic("Git staged deletion selection", stagedDeleted),
      );
    }
    diagnostics.push(
      boundedGitDiagnostic("Git staged deletion selection", stagedDeleted),
    );
    const stream = gitSelectionStream(
      [],
      metadata,
      options.policy.policy.limits,
      0,
      0,
      Math.min(
        MAX_GIT_OUTPUT_BYTES,
        result.outputBytes + stagedDeleted.outputBytes,
      ),
      stagedDeleted.durationMs,
      true,
      stagedDeleted.status === "duration",
    );
    return {
      records: [],
      evidence: selectionEvidence(
        [],
        0,
        0,
        true,
        stagedDeleted.status === "duration",
        options.policy.policy.limits,
      ),
      omissions: [],
      gitStream: stream,
      gitMetadata: metadata,
      gitStatus: "error",
      gitDiagnostics: diagnostics,
    };
  }
  const deleted = await runGitCommand(
    options.root.lexical,
    [
      "ls-files",
      "--deleted",
      "--full-name",
      "--deduplicate",
      "-z",
      "--",
      repositoryRelative === "." ? "." : `${repositoryRelative}/`,
    ],
    options.execution,
  );
  if (deleted.status !== "ok") {
    if (deleted.status === "error") {
      throw new GitProviderFailure(
        gitFailureStatus(deleted, "deleted"),
        boundedGitDiagnostic("Git deleted-path selection", deleted),
      );
    }
    diagnostics.push(
      boundedGitDiagnostic("Git deleted-path selection", deleted),
    );
    const stream = gitSelectionStream(
      [],
      metadata,
      options.policy.policy.limits,
      0,
      0,
      Math.min(
        MAX_GIT_OUTPUT_BYTES,
        result.outputBytes + stagedDeleted.outputBytes + deleted.outputBytes,
      ),
      result.durationMs + stagedDeleted.durationMs + deleted.durationMs,
      true,
      deleted.status === "duration",
    );
    return {
      records: [],
      evidence: selectionEvidence(
        [],
        0,
        0,
        true,
        deleted.status === "duration",
        options.policy.policy.limits,
      ),
      omissions: [],
      gitStream: stream,
      gitMetadata: metadata,
      gitStatus: "error",
      gitDiagnostics: diagnostics,
    };
  }
  const outputBytes = Math.min(
    MAX_GIT_OUTPUT_BYTES,
    result.outputBytes + stagedDeleted.outputBytes + deleted.outputBytes,
  );
  const outputOverflow =
    result.outputBytes + stagedDeleted.outputBytes + deleted.outputBytes >
    MAX_GIT_OUTPUT_BYTES;
  const selectionOutput = outputOverflow
    ? Buffer.alloc(0)
    : Buffer.concat([result.stdout, stagedDeleted.stdout, deleted.stdout]);
  let paths: string[];
  try {
    paths = outputOverflow ? [] : decodeGitPaths(selectionOutput);
  } catch (error) {
    throw new GitProviderFailure("error", "Git returned invalid path data");
  }
  const records: PhysicalSelectionRecord[] = [];
  const omissions: WorkflowContentSnapshotOmission[] = [];
  let visitedNodeCount = 0;
  let encodedBytes = 0;
  let overflow = false;
  let unstable = false;
  const outputDurationMs =
    result.durationMs + stagedDeleted.durationMs + deleted.durationMs;
  const seen = new Set<string>();
  const literalIncludePaths = literalSnapshotIncludePaths(
    options.policy,
    repositoryRelative,
  );
  for (const rawPath of [
    ...paths,
    ...literalIncludePaths.filter((candidate) => !paths.includes(candidate)),
  ]) {
    if (!hasExecutionBudget(options.execution)) {
      overflow = true;
      break;
    }
    visitedNodeCount += 1;
    if (visitedNodeCount > options.policy.policy.limits.maxVisitedNodes) {
      overflow = true;
      break;
    }
    const directoryRecord = rawPath.endsWith("/");
    const repositoryPath = directoryRecord ? rawPath.slice(0, -1) : rawPath;
    const relative = relativeGitPath(repositoryRelative, repositoryPath);
    if (relative === null || relative.length === 0) continue;
    if (isGitMetadataPath(relative)) continue;
    try {
      relativePath(relative, "Git snapshot path");
    } catch (error) {
      throw new GitProviderFailure("error", "Git returned an unsafe path");
    }
    const target = path.resolve(options.root.lexical, ...relative.split("/"));
    if (
      options.protectedRoots.some((protectedRoot) =>
        isScopePath(protectedRoot, target),
      )
    ) {
      continue;
    }
    const included = isIncluded(options.policy, relative, options.execution);
    const directoryMayContainIncludedPath =
      directoryRecord &&
      !excludesDirectory(options.policy, relative) &&
      gitPathMayBeSelected(options.policy, relative);
    if (!included && !directoryMayContainIncludedPath) continue;
    if (seen.has(relative)) continue;
    seen.add(relative);
    if (
      metadataResult.nestedRepositoryPaths.includes(repositoryPath) ||
      (await hasNestedGitBoundary(options.root.lexical, relative))
    ) {
      throw new GitProviderFailure(
        "nested-repository",
        "Git snapshot scope reaches a nested repository boundary",
      );
    }
    let stat: import("node:fs").Stats | null = null;
    try {
      stat = await fs.lstat(target);
    } catch (error) {
      if (!isMissing(error) && !isUnreadable(error)) throw error;
      if (isUnreadable(error)) {
        omissions.push({
          path: relative,
          size: null,
          type: "file",
          reason: "unreadable",
        });
        unstable = true;
      }
    }
    const type: PhysicalSelectionRecord["type"] = directoryRecord
      ? "directory"
      : stat === null
        ? "file"
        : stat.isDirectory()
          ? "directory"
          : stat.isSymbolicLink()
            ? "symlink"
            : stat.isFile()
              ? "file"
              : "other";
    const encoded = Buffer.byteLength(`${type}\u0000${relative}`, "utf8");
    if (
      Buffer.byteLength(relative, "utf8") > MAX_SNAPSHOT_PATH_BYTES ||
      encodedBytes + encoded > MAX_SELECTION_BYTES
    ) {
      overflow = true;
      break;
    }
    records.push({
      path: relative,
      type,
      ...(stat === null && !directoryRecord ? { missing: true } : {}),
    });
    encodedBytes += encoded;
    await options.hooks?.afterNode?.(relative);
  }
  if (options.execution.expired) overflow = true;
  const stream = gitSelectionStream(
    records,
    metadata,
    options.policy.policy.limits,
    visitedNodeCount,
    encodedBytes,
    outputBytes,
    outputDurationMs,
    overflow || outputOverflow,
    unstable,
  );
  return {
    records,
    evidence: selectionEvidence(
      records,
      visitedNodeCount,
      encodedBytes,
      overflow,
      unstable,
      options.policy.policy.limits,
    ),
    omissions,
    gitStream: stream,
    gitMetadata: metadata,
    gitStatus: "available",
    gitDiagnostics: diagnostics,
  };
}

function captureForGitFailure(
  policy: WorkflowContentSnapshotPolicy,
  status: WorkflowGitSnapshotEvidence["status"],
  diagnostic: string,
  now: Date | undefined,
): WorkflowContentSnapshotManifest {
  const stream = emptyGitSelectionStream(policy.limits);
  const evidence = gitFailureEvidence(status, diagnostic);
  const manifest: WorkflowContentSnapshotManifest = {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
    kind: "workflow-content-snapshot",
    origin: "explicit",
    capture: {
      provider: GIT_PROVIDER,
      gitSelection: {
        schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION,
        status: "stable",
        before: stream,
        after: stream,
      },
      gitEvidence: evidence,
    },
    createdAt: (now ?? new Date()).toISOString(),
    complete: false,
    policy,
    limits: policy.limits,
    entries: [],
    omitted: [
      {
        path: ".",
        size: null,
        type: "directory",
        reason: gitFailureOmissionReason(status),
      },
    ],
    omittedCount: 1,
  };
  return parseWorkflowContentSnapshotManifest(manifest);
}

async function captureWorkflowContentSnapshotInternal(
  options: CaptureWorkflowContentSnapshotOptions,
): Promise<WorkflowContentSnapshotManifest> {
  const policy = resolveSnapshotPolicy(options.policy);
  const root = await resolveRoot(options.root);
  const protectedRoots = await resolveProtectedRoots(
    root,
    options.protectedRoots ?? [],
  );
  for (const protectedRoot of protectedRoots) {
    if (scopeOverlapsProtectedRoot(root.lexical, protectedRoot, policy)) {
      throw new WorkflowContentSnapshotError(
        snapshotUnsafeScopeFinding(
          "Workflow content snapshot scope overlaps a protected repository exclusion.",
        ),
      );
    }
  }
  const execution = createExecution(policy.policy.limits);
  const requestedProvider = policy.policy.provider;
  let selectedProvider: WorkflowContentSnapshotProvider = requestedProvider;
  let fallback: WorkflowContentSnapshotFallback | undefined;
  let gitFailure: WorkflowGitSnapshotEvidence | undefined;
  let before: PhysicalSelectionResult;
  if (requestedProvider === GIT_PROVIDER) {
    try {
      before = await enumerateGitTree({
        root,
        policy,
        protectedRoots,
        execution,
        hooks: options.hooks,
      });
    } catch (error) {
      const failure =
        error instanceof GitProviderFailure
          ? error
          : new GitProviderFailure("error", "Git snapshot provider failed");
      if (
        policy.policy.fallback === PHYSICAL_PROVIDER &&
        failure.status !== "nested-repository"
      ) {
        selectedProvider = PHYSICAL_PROVIDER;
        fallback = {
          from: GIT_PROVIDER,
          to: PHYSICAL_PROVIDER,
          reason:
            failure.status === "unavailable"
              ? "git-metadata-unavailable"
              : "git-provider-error",
        };
        gitFailure = gitFailureEvidence(failure.status, failure.message);
        before = await enumeratePhysicalTree({
          root,
          policy,
          protectedRoots,
          execution,
          hooks: options.hooks,
        });
      } else {
        return captureForGitFailure(
          policy.policy,
          failure.status,
          failure.message,
          options.now,
        );
      }
    }
  } else {
    before = await enumeratePhysicalTree({
      root,
      policy,
      protectedRoots,
      execution,
      hooks: options.hooks,
    });
  }
  await options.hooks?.afterInitialSelection?.();
  const entries: WorkflowContentSnapshotEntry[] = [];
  const captured: CapturedFile[] = [];
  const omitted: WorkflowContentSnapshotOmission[] = [];
  const omissionKeys = new Set<string>();
  let omittedCount = 0;
  let overflowCount = 0;
  let overflowHash = sha256("workflow-content-snapshot-omission-overflow.v1");
  let totalBytes = 0;

  const foldOverflow = (value: unknown): void => {
    overflowCount += 1;
    overflowHash = sha256(
      `${overflowHash}\n${JSON.stringify(stableValue(value))}`,
    );
  };
  const omit = (value: WorkflowContentSnapshotOmission): void => {
    const key = snapshotIdentityOmissionKey(value);
    if (omissionKeys.has(key)) return;
    omissionKeys.add(key);
    omittedCount += 1;
    if (omitted.length < policy.policy.limits.maxOmissionEntries) {
      omitted.push(value);
      return;
    }
    if (INTEGRITY_OMISSION_REASONS.has(value.reason)) {
      const displacedIndex = omitted.findIndex(
        (candidate) => !INTEGRITY_OMISSION_REASONS.has(candidate.reason),
      );
      if (displacedIndex >= 0) {
        const [displaced] = omitted.splice(displacedIndex, 1);
        if (displaced) foldOverflow(displaced);
        omitted.push(value);
        return;
      }
    }
    foldOverflow(value);
  };

  for (const omission of before.omissions) omit(omission);
  const records = [...before.records].sort((left, right) =>
    left.path.localeCompare(right.path, "en"),
  );
  for (const record of records) {
    if (!hasExecutionBudget(execution)) break;
    if (record.type !== "file") {
      if (record.type === "symlink" || record.type === "other") {
        omit({
          path: record.path,
          size: null,
          type: "other",
          reason: "non-regular",
        });
      }
      continue;
    }
    const target = path.resolve(root.lexical, ...record.path.split("/"));
    let beforeStat: import("node:fs").Stats;
    try {
      beforeStat = await fs.lstat(target);
    } catch (error) {
      if (!hasExecutionBudget(execution)) break;
      if (!isUnreadable(error) && !isMissing(error)) throw error;
      omit({
        path: record.path,
        size: null,
        type: "file",
        reason: isUnreadable(error)
          ? "unreadable"
          : selectedProvider === GIT_PROVIDER && record.missing
            ? "deleted"
            : "changed-during-read",
      });
      continue;
    }
    if (!beforeStat.isFile() || beforeStat.isSymbolicLink()) {
      omit({
        path: record.path,
        size: null,
        type: "other",
        reason: "non-regular",
      });
      continue;
    }
    if (entries.length >= policy.policy.limits.maxFiles) {
      omit({
        path: record.path,
        size: beforeStat.size,
        type: "file",
        reason: "file-count",
      });
      continue;
    }
    if (beforeStat.size > policy.policy.limits.maxFileBytes) {
      omit({
        path: record.path,
        size: beforeStat.size,
        type: "file",
        reason: "file-size",
      });
      continue;
    }
    if (totalBytes + beforeStat.size > policy.policy.limits.maxTotalBytes) {
      omit({
        path: record.path,
        size: beforeStat.size,
        type: "file",
        reason: "total-size",
      });
      continue;
    }
    let realPath: string;
    try {
      realPath = await fs.realpath(target);
    } catch (error) {
      if (!hasExecutionBudget(execution)) break;
      if (!isUnreadable(error) && !isMissing(error)) throw error;
      omit({
        path: record.path,
        size: beforeStat.size,
        type: "file",
        reason: isUnreadable(error) ? "unreadable" : "changed-during-read",
      });
      continue;
    }
    if (
      !isInside(root.real, realPath) ||
      protectedRoots.some(
        (protectedRoot) =>
          protectedRoot.realPath !== null &&
          isInside(protectedRoot.realPath, realPath),
      )
    ) {
      throw new WorkflowContentSnapshotError(
        snapshotUnsafeScopeFinding(
          "Workflow content snapshot file escapes its declared root",
        ),
      );
    }
    await options.hooks?.beforeFileRead?.(record.path);
    const hashed = await hashFileBounded(
      target,
      beforeStat,
      policy.policy.limits,
      execution,
    );
    await options.hooks?.afterFileRead?.(record.path);
    if (hashed.status !== "complete") {
      omit({
        path: record.path,
        size: hashed.status === "duration" ? beforeStat.size : null,
        type: "file",
        reason:
          hashed.status === "duration"
            ? "duration"
            : hashed.status === "unreadable"
              ? "unreadable"
              : "changed-during-read",
      });
      if (hashed.status === "duration") break;
      continue;
    }
    entries.push({
      path: record.path,
      hash: hashed.hash,
      size: hashed.stat.size,
      type: "file",
    });
    totalBytes += hashed.stat.size;
    captured.push({
      path: record.path,
      target,
      realPath,
      stat: hashed.stat,
    });
  }

  for (const capturedFile of captured) {
    if (!hasExecutionBudget(execution)) break;
    let current: import("node:fs").Stats;
    let currentRealPath: string;
    try {
      current = await fs.lstat(capturedFile.target);
      currentRealPath = await fs.realpath(capturedFile.target);
    } catch (error) {
      if (!hasExecutionBudget(execution)) break;
      if (!isUnreadable(error) && !isMissing(error)) throw error;
      const entry = entries.find(
        (candidate) => candidate.path === capturedFile.path,
      );
      if (entry) {
        entries.splice(entries.indexOf(entry), 1);
        totalBytes -= entry.size;
      }
      omit({
        path: capturedFile.path,
        size: null,
        type: "file",
        reason: isUnreadable(error) ? "unreadable" : "changed-during-read",
      });
      continue;
    }
    if (
      !current.isFile() ||
      currentRealPath !== capturedFile.realPath ||
      !sameStat(capturedFile.stat, current)
    ) {
      const entry = entries.find(
        (candidate) => candidate.path === capturedFile.path,
      );
      if (entry) {
        entries.splice(entries.indexOf(entry), 1);
        totalBytes -= entry.size;
      }
      omit({
        path: capturedFile.path,
        size: current.isFile() ? current.size : null,
        type: current.isFile() ? "file" : "other",
        reason: "changed-during-read",
      });
    }
  }

  let after: PhysicalSelectionResult;
  if (hasExecutionBudget(execution)) {
    try {
      after =
        selectedProvider === GIT_PROVIDER
          ? await enumerateGitTree({
              root,
              policy,
              protectedRoots,
              execution,
            })
          : await enumeratePhysicalTree({
              root,
              policy,
              protectedRoots,
              execution,
            });
    } catch (error) {
      if (selectedProvider !== GIT_PROVIDER) throw error;
      const failure =
        error instanceof GitProviderFailure
          ? error
          : new GitProviderFailure("error", "Git snapshot provider failed");
      if (
        policy.policy.fallback === PHYSICAL_PROVIDER &&
        failure.status !== "nested-repository"
      ) {
        selectedProvider = PHYSICAL_PROVIDER;
        fallback ??= {
          from: GIT_PROVIDER,
          to: PHYSICAL_PROVIDER,
          reason:
            failure.status === "unavailable"
              ? "git-metadata-unavailable"
              : "git-provider-error",
        };
        gitFailure ??= gitFailureEvidence(failure.status, failure.message);
        before = await enumeratePhysicalTree({
          root,
          policy,
          protectedRoots,
          execution,
        });
        after = await enumeratePhysicalTree({
          root,
          policy,
          protectedRoots,
          execution,
        });
      } else {
        after = gitFailureSelectionResult(
          failure.status,
          failure.message,
          policy.policy.limits,
        );
      }
    }
    for (const omission of after.omissions) omit(omission);
  } else {
    after = {
      records: [],
      evidence: selectionEvidence([], 0, 0, true, true, policy.policy.limits),
      omissions: [],
      ...(selectedProvider === GIT_PROVIDER
        ? {
            gitStream: gitSelectionStream(
              [],
              emptyGitMetadata(),
              policy.policy.limits,
              0,
              0,
              0,
              0,
              true,
              true,
            ),
            gitMetadata: emptyGitMetadata(),
            gitStatus: "error" as const,
            gitDiagnostics: ["Git selection exceeded its duration bound"],
          }
        : {}),
    };
  }
  const selection =
    selectedProvider === PHYSICAL_PROVIDER
      ? physicalSelectionEvidence(before.evidence, after.evidence)
      : null;
  const gitSelection =
    selectedProvider === GIT_PROVIDER && before.gitStream && after.gitStream
      ? gitSelectionEvidence(before.gitStream, after.gitStream)
      : null;
  const gitEvidence =
    selectedProvider === GIT_PROVIDER
      ? {
          schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
          status: gitEvidenceStatus(before.gitStatus, after.gitStatus),
          before: before.gitMetadata ?? emptyGitMetadata(),
          after: after.gitMetadata ?? emptyGitMetadata(),
          diagnostics: [
            ...new Set([
              ...(before.gitDiagnostics ?? []),
              ...(after.gitDiagnostics ?? []),
            ]),
          ].slice(0, MAX_GIT_DIAGNOSTICS),
        }
      : gitFailure;
  if (selectedProvider === GIT_PROVIDER) {
    const gitEnumerationOverflow =
      before.gitStream?.overflow ||
      after.gitStream?.overflow ||
      execution.expired;
    if (gitEnumerationOverflow) {
      omit({
        path: ".",
        size: null,
        type: "directory",
        reason: "git-enumeration-limit",
      });
    }
    if (
      gitSelection &&
      (gitSelection.status === "changed" ||
        gitSelection.status === "overflow-and-changed")
    ) {
      omit({
        path: ".",
        size: null,
        type: "directory",
        reason: "git-selection-changed",
      });
    }
    if (
      after.gitStatus &&
      after.gitStatus !== "available" &&
      !after.gitStream?.overflow &&
      !execution.expired
    ) {
      omit({
        path: ".",
        size: null,
        type: "directory",
        reason: gitFailureOmissionReason(after.gitStatus),
      });
    }
  } else if (
    before.evidence.overflow ||
    after.evidence.overflow ||
    execution.expired
  ) {
    omit({
      path: ".",
      size: null,
      type: "directory",
      reason: "physical-enumeration-limit",
    });
  }
  if (
    selection &&
    (selection.status === "changed" ||
      selection.status === "overflow-and-changed")
  ) {
    omit({
      path: ".",
      size: null,
      type: "directory",
      reason: "physical-selection-changed",
    });
  }
  if (execution.expired) {
    omit({ path: ".", size: null, type: "directory", reason: "duration" });
  }
  entries.sort((left, right) => left.path.localeCompare(right.path, "en"));
  omitted.sort((left, right) => {
    const pathOrder = left.path.localeCompare(right.path, "en");
    return pathOrder !== 0
      ? pathOrder
      : snapshotOmissionSortKey(left).localeCompare(
          snapshotOmissionSortKey(right),
          "en",
        );
  });
  const buildManifest = (): WorkflowContentSnapshotManifest => ({
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
    kind: "workflow-content-snapshot",
    origin: "explicit",
    capture: {
      provider: selectedProvider,
      ...(selectedProvider !== requestedProvider
        ? {
            requestedProvider,
            fallback,
          }
        : {}),
      ...(selection ? { physicalSelection: selection } : {}),
      ...(gitSelection ? { gitSelection } : {}),
      ...(gitEvidence ? { gitEvidence } : {}),
    },
    createdAt: (options.now ?? new Date()).toISOString(),
    complete: omittedCount === 0,
    policy: policy.policy,
    limits: policy.policy.limits,
    entries,
    omitted,
    omittedCount,
    ...(overflowCount > 0
      ? {
          omissionOverflow: {
            ref: `workflow-snapshot://omitted-overflow/${overflowHash}`,
            hash: overflowHash,
            count: overflowCount,
          },
        }
      : {}),
  });
  let manifest = buildManifest();
  while (
    Buffer.byteLength(canonicalJson(manifest), "utf8") >
    policy.policy.limits.maxManifestBytes
  ) {
    const compactable = omitted.findIndex(
      (omission) => !INTEGRITY_OMISSION_REASONS.has(omission.reason),
    );
    if (compactable >= 0) {
      const [removed] = omitted.splice(compactable, 1);
      if (removed) foldOverflow(removed);
    } else if (entries.length > 0) {
      const removed = entries.pop()!;
      omittedCount += 1;
      foldOverflow({
        path: removed.path,
        size: removed.size,
        type: "file",
        reason: "manifest-size",
      });
    } else {
      throw new WorkflowContentSnapshotError(
        snapshotStorageFailedFinding(
          "Workflow content snapshot manifest metadata exceeds its configured bound.",
        ),
      );
    }
    manifest = buildManifest();
  }
  return parseWorkflowContentSnapshotManifest(manifest);
}

export async function captureWorkflowContentSnapshot(
  options: CaptureWorkflowContentSnapshotOptions,
): Promise<WorkflowContentSnapshotManifest> {
  try {
    return await captureWorkflowContentSnapshotInternal({
      ...options,
      protectedRoots: [
        ...DEFAULT_PROTECTED_SNAPSHOT_ROOTS,
        ...(options.protectedRoots ?? []),
      ],
    });
  } catch (error) {
    if (error instanceof WorkflowContentSnapshotError) throw error;
    throw new WorkflowContentSnapshotError(
      snapshotStorageFailedFinding(
        "Workflow content snapshot capture failed without a safe diagnostic.",
      ),
      { cause: error },
    );
  }
}

export async function stageWorkflowContentSnapshot(
  options: StageWorkflowContentSnapshotOptions,
): Promise<WorkflowContentSnapshotReference> {
  const manifest = parseWorkflowContentSnapshotManifest(options.manifest);
  const reference = referenceFor(manifest);
  const content = canonicalJson(manifest);
  try {
    const existing = await options.transition.read(
      reference.path,
      manifest.limits.maxManifestBytes,
      "Workflow content snapshot",
    );
    if (existing !== null) {
      const parsed = parseWorkflowContentSnapshotManifest(
        JSON.parse(existing) as unknown,
      );
      if (hashWorkflowContentSnapshot(parsed) !== reference.hash) {
        throw new Error("Workflow content snapshot identity changed");
      }
      return reference;
    }
    await options.transition.write(
      reference.path,
      content,
      manifest.limits.maxManifestBytes,
      "Workflow content snapshot",
    );
    return reference;
  } catch (error) {
    if (error instanceof WorkflowContentSnapshotError) throw error;
    throw new WorkflowContentSnapshotError(
      snapshotStorageFailedFinding(
        "Workflow content snapshot evidence could not be persisted.",
        WORKFLOW_CONTENT_SNAPSHOT_DIRECTORY,
      ),
      { cause: error },
    );
  }
}
