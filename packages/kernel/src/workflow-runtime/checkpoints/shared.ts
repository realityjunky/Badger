import { promises as fs } from "node:fs";
import path from "node:path";
import {
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from "../../engine/protected-project-path.js";
import type {
  EngineAction,
  RunState,
  RuntimeIdentity,
} from "../../engine/types.js";
import type { SkillPackage } from "../../skill-runtime/types.js";
import type {
  WorkflowArtifactVersion,
  WorkflowDurabilityProfile,
  WorkflowProtocol,
} from "../../types.js";
import { sha256, stableValue } from "../../util.js";
import {
  validateWorkflowArtifactState,
  validateWorkflowArtifactVersion,
} from "../artifacts.js";
import { parseExecutionIdentity as parseExecution } from "../execution.js";
export interface WorkflowCheckpointMaterialIdentity {
  path: string;
  exists: boolean;
  bytes: number;
  sha256: string | null;
}

export interface WorkflowCheckpointMaterialReference extends WorkflowCheckpointMaterialIdentity {
  contentPath: string | null;
}

export interface WorkflowCheckpointArtifactVersionReference {
  artifactId: string;
  versionId: string;
  path: string;
  contentHash: string;
  bytes: number;
}

let configuredFault:
  | ((boundary: { phase: string; path?: string }) => void | Promise<void>)
  | undefined;

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}

export function contentIdentity(content: string | null): {
  exists: boolean;
  bytes: number;
  sha256: string | null;
} {
  if (content === null) return { exists: false, bytes: 0, sha256: null };
  const bytes = Buffer.byteLength(content, "utf8");
  return { exists: true, bytes, sha256: sha256(Buffer.from(content, "utf8")) };
}

export function identityOf(
  value:
    WorkflowCheckpointMaterialReference | WorkflowCheckpointMaterialIdentity,
): WorkflowCheckpointMaterialIdentity {
  return {
    path: value.path,
    exists: value.exists,
    bytes: value.bytes,
    sha256: value.sha256,
  };
}

export function sameIdentity(
  left: WorkflowCheckpointMaterialIdentity,
  right: WorkflowCheckpointMaterialIdentity,
): boolean {
  return (
    left.path === right.path &&
    left.exists === right.exists &&
    left.bytes === right.bytes &&
    left.sha256 === right.sha256
  );
}

export function sameStableValue(left: unknown, right: unknown): boolean {
  return (
    JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right))
  );
}

export function parseExecutionIdentity(value: unknown, label: string) {
  return parseExecution(value, false, label);
}

export function setWorkflowCheckpointFaultForTests(
  fault: (boundary: { phase: string; path?: string }) => void | Promise<void>,
): void {
  configuredFault = fault;
}

export function clearWorkflowCheckpointFaultForTests(): void {
  configuredFault = undefined;
}

export async function invokeFault(boundary: {
  phase: string;
  path?: string;
}): Promise<void> {
  const configured = process.env.BADGER_WORKFLOW_TEST_CHECKPOINT_FAULT_BOUNDARY;
  const value = boundary.path
    ? `${boundary.phase}:${boundary.path}`
    : boundary.phase;
  if (configured === boundary.phase || configured === value) {
    throw new Error("deterministic workflow checkpoint fault");
  }
  await configuredFault?.(boundary);
}

async function physicalArtifactBytes(
  runRoot: string,
  protocol: WorkflowProtocol,
  version: WorkflowArtifactVersion,
  maxBytes: number,
): Promise<number> {
  await validateWorkflowArtifactVersion(runRoot, protocol, version);
  if (version.receipt) return version.receipt.size;
  const inspection = await inspectProtectedProjectPath(runRoot, version.path, {
    label: `Workflow checkpoint artifact ${version.id}`,
    expected: "any",
  });
  if (!inspection.exists)
    throw new Error(`Workflow checkpoint artifact is missing: ${version.id}`);
  if (inspection.kind === "file") {
    return (
      await readProtectedProjectFile(runRoot, version.path, maxBytes, {
        label: `Workflow checkpoint artifact ${version.id}`,
      })
    ).bytes.length;
  }
  let total = 0;
  async function walk(relativePath: string): Promise<void> {
    const current = await inspectProtectedProjectPath(runRoot, relativePath, {
      label: `Workflow checkpoint artifact ${version.id}`,
      expected: "directory",
    });
    for (const entry of (
      await fs.readdir(current.target, { withFileTypes: true })
    ).sort((left, right) => left.name.localeCompare(right.name))) {
      const child = path.posix.join(relativePath, entry.name);
      if (entry.isSymbolicLink()) {
        throw new Error(
          `Workflow checkpoint artifact crosses a symbolic link: ${child}`,
        );
      }
      if (entry.isDirectory()) {
        await walk(child);
        continue;
      }
      if (!entry.isFile())
        throw new Error(
          `Workflow checkpoint artifact has an invalid entry: ${child}`,
        );
      total += (
        await readProtectedProjectFile(runRoot, child, maxBytes, {
          label: `Workflow checkpoint artifact ${version.id}`,
        })
      ).bytes.length;
      if (total > maxBytes)
        throw new Error(
          `Workflow checkpoint artifact exceeds ${maxBytes} bytes`,
        );
    }
  }
  await walk(version.path);
  return total;
}

export async function artifactVersionReferences(
  runRoot: string,
  pkg: SkillPackage,
  state: RunState,
  profile: WorkflowDurabilityProfile,
): Promise<WorkflowCheckpointArtifactVersionReference[]> {
  const versions = state.workflowRuntime?.artifactVersions ?? [];
  if (!pkg.runtime)
    throw new Error("Workflow checkpoint package has no runtime");
  validateWorkflowArtifactState(
    pkg.runtime.protocol,
    state.runId,
    state.runtimeIdentity?.nodeToStep ?? {},
    state.workflowRuntime!,
  );
  const references: WorkflowCheckpointArtifactVersionReference[] = [];
  for (const version of versions) {
    const bytes = await physicalArtifactBytes(
      runRoot,
      pkg.runtime.protocol,
      version,
      profile.bounds.artifactsBytes,
    );
    references.push({
      artifactId: version.artifactId,
      versionId: version.id,
      path: version.path,
      contentHash: version.contentHash,
      bytes,
    });
  }
  return references.sort(
    (left, right) =>
      left.artifactId.localeCompare(right.artifactId) ||
      left.versionId.localeCompare(right.versionId),
  );
}

export function currentNodeIdentity(
  state: RunState,
  identity: RuntimeIdentity,
  pending: EngineAction | null,
): string | null {
  const step = pending?.stepId ?? state.currentStep;
  if (!step) return null;
  return (
    Object.entries(identity.nodeToStep).find(
      ([, stepId]) => stepId === step,
    )?.[0] ?? null
  );
}
