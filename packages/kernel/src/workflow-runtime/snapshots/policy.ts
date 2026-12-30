import { promises as fs } from "node:fs";
import path from "node:path";

import {
  snapshotUnsafeScopeFinding,
  type WorkflowFinding,
} from "../findings.js";
import type {
  WorkflowContentSnapshotLimits,
  WorkflowContentSnapshotOmission,
  WorkflowContentSnapshotPolicy,
  WorkflowContentSnapshotProvider,
  WorkflowGitSnapshotEvidence,
  WorkflowGitSnapshotSelection,
  WorkflowGitSnapshotSelectionStream,
  WorkflowPhysicalSnapshotSelection,
  WorkflowPhysicalSnapshotSelectionStream,
} from "../../types.js";

import {
  canonicalHash,
  isGitMetadataPath,
  isInside,
  portableRelative,
} from "./paths.js";
import {
  compileWorkflowContentSnapshotPattern,
  normalizeSnapshotPattern,
  patternMatchesPathOrDescendant,
  positiveBound,
} from "./pattern.js";
import type { SnapshotPatternMatcher } from "./pattern.js";
import {
  GIT_PROVIDER,
  HASH_PATTERN,
  MAX_GIT_DIAGNOSTICS,
  MAX_GIT_DIAGNOSTIC_BYTES,
  PHYSICAL_PROVIDER,
  SNAPSHOT_LIMIT_KEYS,
  SNAPSHOT_POLICY_KEYS,
  WORKFLOW_CONTENT_SNAPSHOT_POLICY_HASH_TAG,
  assertKnownFields,
  emptyGitMetadata,
  gitSelectionStream,
  hasExecutionBudget,
  isMissing,
  isRecord,
  sameGitSelectionStream,
  sameSelectionStream,
  selectionEvidence,
} from "./shared.js";
import type { PhysicalSelectionResult, SnapshotExecution } from "./shared.js";

export const WORKFLOW_CONTENT_SNAPSHOT_DIRECTORY = ".badger/content-snapshots";

export const WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION = 1 as const;

export const WORKFLOW_CONTENT_SNAPSHOT_POLICY_SCHEMA_VERSION = 1 as const;

export const WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION = 1 as const;

export const WORKFLOW_CONTENT_SNAPSHOT_DEFAULT_LIMITS = {
  maxFiles: 10_000,
  maxFileBytes: 5 * 1024 * 1024,
  maxTotalBytes: 64 * 1024 * 1024,
  maxManifestBytes: 1024 * 1024,
  maxVisitedNodes: 20_000,
  maxDurationMs: 60_000,
  maxOmissionEntries: 1_000,
} as const satisfies WorkflowContentSnapshotLimits;

export interface ResolvedSnapshotPolicy {
  policy: WorkflowContentSnapshotPolicy;
  includeMatchers: SnapshotPatternMatcher[];
  excludeMatchers: SnapshotPatternMatcher[];
  excludedDirectoryPrefixes: string[];
}

export interface ProtectedSnapshotRoot {
  lexicalPath: string;
  realPath: string | null;
  exists: boolean;
}

export interface WorkflowContentSnapshotPolicyInput {
  provider?: WorkflowContentSnapshotProvider;
  fallback?: "physical-tree";
  include: readonly string[];
  exclude?: readonly string[];
  limits?: Partial<WorkflowContentSnapshotLimits>;
  hash?: string;
}

export class WorkflowContentSnapshotError extends Error {
  readonly finding: WorkflowFinding;

  constructor(finding: WorkflowFinding, options?: { cause?: unknown }) {
    super(finding.message, options);
    this.name = "WorkflowContentSnapshotError";
    this.finding = finding;
  }
}

function policyHashValue(
  policy: Omit<WorkflowContentSnapshotPolicy, "hash">,
): string {
  return canonicalHash(policy, WORKFLOW_CONTENT_SNAPSHOT_POLICY_HASH_TAG);
}

export function normalizedLimits(
  limits: Partial<WorkflowContentSnapshotLimits> | undefined,
): WorkflowContentSnapshotLimits {
  if (limits !== undefined) {
    if (!isRecord(limits)) {
      throw new Error("Workflow content snapshot limits must be an object");
    }
    assertKnownFields(
      limits,
      SNAPSHOT_LIMIT_KEYS,
      "Workflow content snapshot limits",
    );
  }
  const value = {
    ...WORKFLOW_CONTENT_SNAPSHOT_DEFAULT_LIMITS,
    ...(limits ?? {}),
  };
  return {
    maxFiles: positiveBound(value.maxFiles, "maxFiles"),
    maxFileBytes: positiveBound(value.maxFileBytes, "maxFileBytes"),
    maxTotalBytes: positiveBound(value.maxTotalBytes, "maxTotalBytes"),
    maxManifestBytes: positiveBound(value.maxManifestBytes, "maxManifestBytes"),
    maxVisitedNodes: positiveBound(value.maxVisitedNodes, "maxVisitedNodes"),
    maxDurationMs: positiveBound(value.maxDurationMs, "maxDurationMs"),
    maxOmissionEntries: positiveBound(
      value.maxOmissionEntries,
      "maxOmissionEntries",
    ),
  };
}

function normalizedPatterns(
  values: readonly string[],
  label: string,
): string[] {
  return [
    ...new Set(values.map((value) => normalizeSnapshotPattern(value, label))),
  ].sort((left, right) => left.localeCompare(right, "en"));
}

export function createWorkflowContentSnapshotPolicy(
  input: WorkflowContentSnapshotPolicyInput,
): WorkflowContentSnapshotPolicy {
  if (!isRecord(input)) {
    throw new Error("Workflow content snapshot policy must be an object");
  }
  assertKnownFields(
    input,
    new Set(["provider", "fallback", "include", "exclude", "limits", "hash"]),
    "Workflow content snapshot policy",
  );
  const provider = input.provider ?? PHYSICAL_PROVIDER;
  if (provider !== PHYSICAL_PROVIDER && provider !== GIT_PROVIDER) {
    throw new Error(
      `Unsupported Workflow content snapshot provider: ${provider}`,
    );
  }
  if (input.fallback !== undefined && input.fallback !== PHYSICAL_PROVIDER) {
    throw new Error("Unsupported Workflow content snapshot fallback");
  }
  if (input.fallback !== undefined && provider !== GIT_PROVIDER) {
    throw new Error(
      "Workflow content snapshot fallback requires the Git provider",
    );
  }
  const include = normalizedPatterns(
    input.include,
    "Workflow snapshot include",
  );
  if (include.length === 0) {
    throw new Error("Workflow snapshot include must not be empty");
  }
  const exclude = normalizedPatterns(
    input.exclude ?? [],
    "Workflow snapshot exclude",
  );
  const policyWithoutHash: Omit<WorkflowContentSnapshotPolicy, "hash"> = {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_POLICY_SCHEMA_VERSION,
    provider,
    ...(input.fallback ? { fallback: input.fallback } : {}),
    include,
    exclude,
    limits: normalizedLimits(input.limits),
  };
  const hash = policyHashValue(policyWithoutHash);
  if (input.hash !== undefined && input.hash !== hash) {
    throw new Error("Workflow content snapshot policy hash is invalid");
  }
  return { ...policyWithoutHash, hash };
}

export function parseWorkflowContentSnapshotPolicy(
  value: unknown,
): WorkflowContentSnapshotPolicy {
  if (!isRecord(value)) {
    throw new Error(
      "Invalid Workflow content snapshot policy: must be an object",
    );
  }
  assertKnownFields(
    value,
    SNAPSHOT_POLICY_KEYS,
    "Workflow content snapshot policy",
  );
  if (value.schemaVersion !== WORKFLOW_CONTENT_SNAPSHOT_POLICY_SCHEMA_VERSION) {
    throw new Error("Unsupported Workflow content snapshot policy schema");
  }
  if (value.provider !== PHYSICAL_PROVIDER && value.provider !== GIT_PROVIDER) {
    throw new Error("Unsupported Workflow content snapshot provider");
  }
  if (value.fallback !== undefined && value.fallback !== PHYSICAL_PROVIDER) {
    throw new Error("Unsupported Workflow content snapshot fallback");
  }
  if (!Array.isArray(value.include) || !Array.isArray(value.exclude)) {
    throw new Error("Workflow content snapshot policy patterns must be arrays");
  }
  if (!isRecord(value.limits)) {
    throw new Error(
      "Workflow content snapshot policy limits must be an object",
    );
  }
  assertKnownFields(
    value.limits,
    SNAPSHOT_LIMIT_KEYS,
    "Workflow content snapshot limits",
  );
  const policy = createWorkflowContentSnapshotPolicy({
    provider: value.provider as WorkflowContentSnapshotProvider,
    ...(value.fallback !== undefined
      ? { fallback: value.fallback as "physical-tree" }
      : {}),
    include: value.include as string[],
    exclude: value.exclude as string[],
    limits: value.limits as Partial<WorkflowContentSnapshotLimits>,
    hash: typeof value.hash === "string" ? value.hash : undefined,
  });
  if (typeof value.hash !== "string" || !HASH_PATTERN.test(value.hash)) {
    throw new Error("Workflow content snapshot policy hash is invalid");
  }
  return policy;
}

export function resolveSnapshotPolicy(
  value: WorkflowContentSnapshotPolicy | WorkflowContentSnapshotPolicyInput,
): ResolvedSnapshotPolicy {
  const policy =
    "hash" in value && value.hash !== undefined
      ? parseWorkflowContentSnapshotPolicy(value)
      : createWorkflowContentSnapshotPolicy(value);
  return {
    policy,
    includeMatchers: policy.include.map(compileWorkflowContentSnapshotPattern),
    excludeMatchers: policy.exclude.map(compileWorkflowContentSnapshotPattern),
    excludedDirectoryPrefixes: policy.exclude
      .flatMap((pattern) => {
        if (!pattern.endsWith("/**")) return [];
        const prefix = pattern.slice(0, -3);
        return /[*?]/u.test(prefix) ? [] : [prefix];
      })
      .sort((left, right) => left.localeCompare(right, "en")),
  };
}

export function isIncluded(
  policy: ResolvedSnapshotPolicy,
  relative: string,
  execution?: SnapshotExecution,
): boolean {
  const hasBudget = execution ? () => hasExecutionBudget(execution) : undefined;
  if (!policy.includeMatchers.some((matcher) => matcher(relative, hasBudget))) {
    return false;
  }
  return !policy.excludeMatchers.some((matcher) =>
    matcher(relative, hasBudget),
  );
}

export function excludesDirectory(
  policy: ResolvedSnapshotPolicy,
  relative: string,
): boolean {
  return (
    policy.excludedDirectoryPrefixes.includes(relative) ||
    policy.excludeMatchers.some((matcher) => matcher(relative))
  );
}

export function isScopePath(
  protectedRoot: ProtectedSnapshotRoot,
  target: string,
): boolean {
  return (
    isInside(protectedRoot.lexicalPath, target) ||
    (protectedRoot.realPath !== null &&
      isInside(protectedRoot.realPath, target))
  );
}

export async function resolveRoot(
  root: string,
): Promise<{ lexical: string; real: string }> {
  if (typeof root !== "string" || root.length === 0) {
    throw new WorkflowContentSnapshotError(
      snapshotUnsafeScopeFinding("Workflow content snapshot root is invalid"),
    );
  }
  const lexical = path.resolve(root);
  let stat: import("node:fs").Stats;
  try {
    stat = await fs.lstat(lexical);
  } catch (error) {
    throw new WorkflowContentSnapshotError(
      snapshotUnsafeScopeFinding(
        "Workflow content snapshot root is unavailable",
      ),
      { cause: error },
    );
  }
  if (!stat.isDirectory() || stat.isSymbolicLink()) {
    throw new WorkflowContentSnapshotError(
      snapshotUnsafeScopeFinding(
        "Workflow content snapshot root must be a real directory",
      ),
    );
  }
  let real: string;
  try {
    real = await fs.realpath(lexical);
  } catch (error) {
    throw new WorkflowContentSnapshotError(
      snapshotUnsafeScopeFinding(
        "Workflow content snapshot root cannot be resolved",
      ),
      { cause: error },
    );
  }
  return { lexical, real };
}

export async function resolveProtectedRoots(
  root: { lexical: string; real: string },
  values: readonly string[],
): Promise<ProtectedSnapshotRoot[]> {
  const result: ProtectedSnapshotRoot[] = [];
  for (const value of values) {
    if (typeof value !== "string" || value.length === 0) {
      throw new WorkflowContentSnapshotError(
        snapshotUnsafeScopeFinding(
          "Workflow content snapshot exclusion is invalid",
        ),
      );
    }
    const lexicalPath = path.isAbsolute(value)
      ? path.resolve(value)
      : path.resolve(root.lexical, value);
    if (lexicalPath === root.lexical) {
      throw new WorkflowContentSnapshotError(
        snapshotUnsafeScopeFinding(
          "Workflow content snapshot exclusion cannot be the declared root",
        ),
      );
    }
    if (!isInside(root.lexical, lexicalPath)) {
      if (!path.isAbsolute(value)) {
        throw new WorkflowContentSnapshotError(
          snapshotUnsafeScopeFinding(
            "Workflow content snapshot exclusion must stay inside the root",
          ),
        );
      }
      continue;
    }
    let realPath: string | null = null;
    let exists = false;
    try {
      const stat = await fs.lstat(lexicalPath);
      exists = true;
      if (stat.isSymbolicLink()) {
        throw new WorkflowContentSnapshotError(
          snapshotUnsafeScopeFinding(
            "Workflow content snapshot exclusion cannot be a symbolic link",
          ),
        );
      }
      realPath = await fs.realpath(lexicalPath);
      if (!isInside(root.real, realPath)) {
        throw new WorkflowContentSnapshotError(
          snapshotUnsafeScopeFinding(
            "Workflow content snapshot exclusion resolves outside the root",
          ),
        );
      }
    } catch (error) {
      if (!isMissing(error)) throw error;
    }
    result.push({ lexicalPath, realPath, exists });
  }
  return result;
}

export function scopeOverlapsProtectedRoot(
  root: string,
  protectedRoot: ProtectedSnapshotRoot,
  policy: ResolvedSnapshotPolicy,
): boolean {
  const relative = portableRelative(root, protectedRoot.lexicalPath);
  if (!protectedRoot.exists || !relative || relative.startsWith(".."))
    return false;
  return policy.policy.include.some((pattern) =>
    patternMatchesPathOrDescendant(pattern, relative),
  );
}

export function gitPathMayBeSelected(
  policy: ResolvedSnapshotPolicy,
  relative: string,
): boolean {
  if (isIncluded(policy, relative)) return true;
  return (
    policy.policy.include.some((pattern) =>
      patternMatchesPathOrDescendant(pattern, relative),
    ) &&
    !policy.policy.exclude.some((pattern) =>
      patternMatchesPathOrDescendant(pattern, relative),
    )
  );
}

export function literalSnapshotIncludePaths(
  policy: ResolvedSnapshotPolicy,
  repositoryRelative: string,
): string[] {
  return policy.policy.include
    .filter((pattern) => !/[*?]/u.test(pattern))
    .map((pattern) =>
      repositoryRelative === "." ? pattern : `${repositoryRelative}/${pattern}`,
    )
    .filter((repositoryPath) => !isGitMetadataPath(repositoryPath));
}

export function physicalSelectionEvidence(
  before: WorkflowPhysicalSnapshotSelectionStream,
  after: WorkflowPhysicalSnapshotSelectionStream,
): WorkflowPhysicalSnapshotSelection | null {
  const hasOverflow = before.overflow || after.overflow;
  const changed =
    before.unstable || after.unstable || !sameSelectionStream(before, after);
  if (!hasOverflow && !changed) return null;
  return {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION,
    status:
      hasOverflow && changed
        ? "overflow-and-changed"
        : hasOverflow
          ? "overflow"
          : "changed",
    before,
    after,
  };
}

export function gitSelectionEvidence(
  before: WorkflowGitSnapshotSelectionStream,
  after: WorkflowGitSnapshotSelectionStream,
): WorkflowGitSnapshotSelection {
  const hasOverflow = before.overflow || after.overflow;
  const changed =
    before.unstable || after.unstable || !sameGitSelectionStream(before, after);
  return {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SELECTION_SCHEMA_VERSION,
    status:
      hasOverflow && changed
        ? "overflow-and-changed"
        : hasOverflow
          ? "overflow"
          : changed
            ? "changed"
            : "stable",
    before,
    after,
  };
}

export function emptyGitSelectionStream(
  limits: WorkflowContentSnapshotLimits = WORKFLOW_CONTENT_SNAPSHOT_DEFAULT_LIMITS,
): WorkflowGitSnapshotSelectionStream {
  return gitSelectionStream(
    [],
    emptyGitMetadata(),
    limits,
    0,
    0,
    0,
    0,
    false,
    false,
  );
}

export function gitFailureEvidence(
  status: WorkflowGitSnapshotEvidence["status"],
  diagnostic: string,
): WorkflowGitSnapshotEvidence {
  const normalizedDiagnostic =
    diagnostic.replace(/[\u0000-\u001f\u007f]+/gu, " ").trim() ||
    "Git provider failed";
  const diagnostics = [
    normalizedDiagnostic.slice(0, MAX_GIT_DIAGNOSTIC_BYTES),
  ].slice(0, MAX_GIT_DIAGNOSTICS);
  const metadata = emptyGitMetadata();
  return {
    schemaVersion: WORKFLOW_CONTENT_SNAPSHOT_SCHEMA_VERSION,
    status,
    before: metadata,
    after: metadata,
    diagnostics,
  };
}

export function gitFailureOmissionReason(
  status: WorkflowGitSnapshotEvidence["status"],
): WorkflowContentSnapshotOmission["reason"] {
  return status === "unavailable"
    ? "git-metadata-unavailable"
    : status === "nested-repository"
      ? "git-nested-repository"
      : "git-provider-error";
}

export function gitFailureSelectionResult(
  status: WorkflowGitSnapshotEvidence["status"],
  diagnostic: string,
  limits: WorkflowContentSnapshotLimits,
): PhysicalSelectionResult {
  const stream = emptyGitSelectionStream(limits);
  const evidence = gitFailureEvidence(status, diagnostic);
  return {
    records: [],
    evidence: selectionEvidence([], 0, 0, false, false, limits),
    omissions: [],
    gitStream: stream,
    gitMetadata: emptyGitMetadata(),
    gitStatus: status,
    gitDiagnostics: evidence.diagnostics,
  };
}
