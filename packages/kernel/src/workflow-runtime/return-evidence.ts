import path from "node:path";
import { promises as fs } from "node:fs";
import { atomicWriteContainedText } from "../engine/contained-atomic-write.js";
import type { RunState, WorkflowRuntimeState } from "../engine/types.js";
import type {
  WorkflowProtocol,
  WorkflowReturnCheckpoint,
  WorkflowArtifactVersion,
} from "../types.js";
import {
  ensureProtectedProjectDirectory,
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from "../engine/protected-project-path.js";
import { sha256, canonicalHash } from "../util.js";
import {
  artifactPathMatches,
  currentWorkflowArtifactVersions,
} from "./artifacts.js";
import { artifactStorageRoot } from "./artifact-receipts.js";
import { supersededWorkflowAttempts } from "./upstream-return.js";

export async function readReturnArtifact(
  root: string,
  protocol: WorkflowProtocol,
  runtime: Readonly<WorkflowRuntimeState>,
  id: string,
  relativePath: string,
) {
  const schema = protocol.outputSchemas.find((candidate) =>
    candidate.artifacts.some((item) => candidate.id + "." + item.id === id),
  );
  const artifact = schema?.artifacts.find(
    (item) => schema.id + "." + item.id === id,
  );
  if (!schema || !artifact)
    throw new Error("Undeclared upstream return artifact: " + id);
  if (!artifactPathMatches(relativePath, artifact.paths))
    throw new Error(
      "Upstream return evidence is outside its declared paths: " + id,
    );
  const storage = artifactStorageRoot(
    root,
    runtime.externalRoots,
    schema,
    artifact,
  );
  const inspected = await inspectProtectedProjectPath(storage, relativePath, {
    expected: "file",
    label: "Scoped upstream recovery evidence",
  });
  const size = (await fs.lstat(inspected.target)).size;
  return (
    await readProtectedProjectFile(storage, relativePath, Math.max(1, size), {
      label: "Scoped upstream recovery evidence",
    })
  ).bytes;
}

export async function validateReturnTrigger(
  root: string,
  protocol: WorkflowProtocol,
  state: RunState,
  checkpoint: WorkflowReturnCheckpoint,
  versions: WorkflowArtifactVersion[],
) {
  const trigger = checkpoint.trigger;
  if (!trigger) return;
  const runtime = state.workflowRuntime!;
  const artifact = versions.find(
    (version) => version.artifactId === trigger.artifact,
  );
  const log = versions.find(
    (version) => version.artifactId === trigger.logArtifact,
  );
  if (!artifact || !log)
    throw new Error(
      "The checkpoint needs a current triggering report and native log",
    );
  const read = async (version: WorkflowArtifactVersion) => {
    const bytes = await readReturnArtifact(
      root,
      protocol,
      runtime,
      version.artifactId,
      version.path,
    );
    if (sha256(bytes) !== version.contentHash)
      throw new Error("The upstream evidence changed during capture");
    return JSON.parse(bytes.toString("utf8"));
  };
  const report = await read(artifact);
  if (trigger.runnerChange && artifact.path === trigger.runnerChange.path) {
    const current = currentWorkflowArtifactVersions(runtime);
    const scope = runtime.artifactVersions.find(
      (version) => version.id === current[trigger.runnerChange!.scopeArtifact],
    );
    if (
      !scope ||
      !report ||
      report.runId !== state.runId ||
      report.attemptId !== runtime.currentAttempt?.id ||
      report.actionId !== state.pending ||
      report.revision !== runtime.revision ||
      report.scopeVersion !== scope.id ||
      report.scopeHash !== scope.contentHash ||
      !report.observedRunner ||
      typeof report.observedRunner !== "object" ||
      Array.isArray(report.observedRunner)
    )
      throw new Error(
        "The runner-change report must identify the current Run, action, Attempt and approved scope",
      );
    const approved = (await read(scope))[trigger.runnerChange.runnerKey];
    if (
      !approved ||
      canonicalHash(approved) === canonicalHash(report.observedRunner)
    )
      throw new Error("The measured runner still matches the approved scope");
    return;
  }
  const entries = await read(log);
  if (!report || report[trigger.passedKey] !== false || !Array.isArray(entries))
    throw new Error(
      "A current failing report in the native log is required for this return",
    );
  const reportHash = canonicalHash(report);
  const seen = new Set<string>();
  for (const entry of entries.reverse()) {
    const result = entry?.[trigger.resultKey];
    if (!result || typeof result[trigger.passedKey] !== "boolean") continue;
    if (trigger.latestBy) {
      const producer = entry[trigger.latestBy];
      if (typeof producer !== "string" || seen.has(producer)) continue;
      seen.add(producer);
    }
    if (canonicalHash(result) === reportHash) return;
  }
  throw new Error(
    "A current failing report in the native log is required for this return",
  );
}

export async function recordRunnerChange(
  root: string,
  protocol: WorkflowProtocol,
  state: RunState,
  checkpoint: WorkflowReturnCheckpoint,
  inspectRunner: () => Promise<Record<string, unknown>>,
) {
  const trigger = checkpoint.trigger;
  const change = trigger?.runnerChange;
  if (!change || !trigger)
    throw new Error("This checkpoint has no declared runner-change report");
  const runtime = state.workflowRuntime!;
  const versionId =
    currentWorkflowArtifactVersions(runtime)[change.scopeArtifact];
  const scope = runtime.artifactVersions.find(
    (version) => version.id === versionId,
  );
  if (!scope) throw new Error("Missing current approved runner scope");
  const bytes = await readReturnArtifact(
    root,
    protocol,
    runtime,
    scope.artifactId,
    scope.path,
  );
  if (sha256(bytes) !== scope.contentHash)
    throw new Error("Approved runner scope changed");
  const approved = JSON.parse(bytes.toString("utf8"))[change.runnerKey];
  const observedRunner = await inspectRunner();
  if (
    !approved ||
    !observedRunner ||
    typeof observedRunner !== "object" ||
    Array.isArray(observedRunner) ||
    !Object.keys(observedRunner).length ||
    canonicalHash(approved) === canonicalHash(observedRunner)
  )
    throw new Error("A change to the measured runner is required");
  const schema = protocol.outputSchemas.find(
    (candidate) => candidate.id === checkpoint.outputSchema,
  )!;
  const artifact = schema.artifacts.find(
    (candidate) => schema.id + "." + candidate.id === trigger.artifact,
  )!;
  const storage = artifactStorageRoot(
    root,
    runtime.externalRoots,
    schema,
    artifact,
  );
  const directory = path.posix.dirname(change.path);
  if (directory !== ".")
    await ensureProtectedProjectDirectory(storage, directory, {
      label: "Runner-change report",
    });
  const report = {
    runId: state.runId,
    revision: runtime.revision,
    attemptId: runtime.currentAttempt!.id,
    actionId: state.pending,
    scopeVersion: scope.id,
    scopeHash: scope.contentHash,
    observedRunner,
  };
  await atomicWriteContainedText(
    path.join(storage, change.path),
    JSON.stringify(report) + "\n",
    { containedRoot: storage, mode: 0o600 },
  );
  return change.path;
}

export async function preserveReturnEvidence(
  root: string,
  protocol: WorkflowProtocol,
  runtime: Readonly<WorkflowRuntimeState>,
  versions: readonly string[],
) {
  const directory = ".badger/upstream-return-evidence";
  await ensureProtectedProjectDirectory(root, directory, {
    label: "Upstream return evidence",
  });
  for (const versionId of versions) {
    const version = runtime.artifactVersions.find(
      (item) => item.id === versionId,
    );
    if (!version)
      throw new Error("Missing upstream Artifact Version " + versionId);
    const bytes = await readReturnArtifact(
      root,
      protocol,
      runtime,
      version.artifactId,
      version.path,
    );
    if (sha256(bytes) !== version.contentHash)
      throw new Error(
        "Return evidence changed after the Decision was presented: " +
          version.artifactId,
      );
    const leaf = directory + "/" + version.contentHash + ".base64";
    const data = bytes.toString("base64");
    try {
      await atomicWriteContainedText(path.join(root, leaf), data, {
        containedRoot: root,
        mode: 0o600,
        exclusive: true,
      });
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
      const previous = await readProtectedProjectFile(
        root,
        leaf,
        Math.max(1, Buffer.byteLength(data)),
        { label: "Saved upstream evidence" },
      );
      if (previous.bytes.toString("utf8") !== data)
        throw new Error("Upstream evidence history changed");
    }
  }
}

export async function measuredReturnBudget(
  root: string,
  protocol: WorkflowProtocol,
  runtime: Readonly<WorkflowRuntimeState>,
  checkpoint: WorkflowReturnCheckpoint,
  version?: WorkflowArtifactVersion,
) {
  const budget = checkpoint.budget;
  if (!budget) return {};
  const schema = protocol.outputSchemas.find(
    (item) => item.id === checkpoint.outputSchema,
  )!;
  const log = schema.artifacts.find(
    (item) => schema.id + "." + item.id === budget.logArtifact,
  )!;
  const bytes = await readReturnArtifact(
    root,
    protocol,
    runtime,
    budget.logArtifact,
    log.paths[0],
  );
  if (
    version &&
    (version.artifactId !== budget.logArtifact ||
      version.contentHash !== sha256(bytes))
  )
    throw new Error("Upstream recovery log changed");
  const events: unknown = JSON.parse(bytes.toString("utf8"));
  if (
    !Array.isArray(events) ||
    events.some(
      (event) => !event || typeof event !== "object" || Array.isArray(event),
    )
  )
    throw new Error("Invalid native operation log");
  return Object.fromEntries(
    budget.counters.map((counter) => [
      counter.id,
      events.filter(
        (event) =>
          counter.present.every((key) => Boolean(event[key])) &&
          counter.absent.every((key) => !event[key]),
      ).length,
    ]),
  );
}

export async function assertReturnBudget(
  root: string,
  protocol: WorkflowProtocol,
  state: RunState,
  nodeId: string,
  operation?: unknown,
) {
  const checkpoint = protocol.nodes.find(
    (node) => node.id === nodeId,
  )?.returnCheckpoint;
  const budget = checkpoint?.budget;
  const runtime = state.workflowRuntime;
  if (!checkpoint || !budget || !runtime) return;
  const superseded = supersededWorkflowAttempts(runtime);
  const approval = [...runtime.decisionReceipts]
    .reverse()
    .find(
      (receipt) =>
        receipt.decisionId === budget.decisionId &&
        !superseded.has(receipt.attemptId),
    );
  const scope = approval?.inputs[budget.scopeInput];
  if (typeof scope !== "string")
    throw new Error("New scoped approval is required before checking");
  const measured = await measuredReturnBudget(
    root,
    protocol,
    runtime,
    checkpoint,
  );
  for (const counter of budget.counters) {
    const prior = runtime.decisionReceipts
      .filter((receipt) => receipt.nodeId === checkpoint.gate)
      .reduce(
        (sum, receipt) =>
          sum + (receipt.upstreamReturn?.spent?.[counter.id] ?? 0),
        0,
      );
    const limit = counter.limits[scope];
    const next =
      typeof operation === "string" && counter.operations.includes(operation)
        ? 1
        : 0;
    if (
      !Number.isSafeInteger(limit) ||
      prior + measured[counter.id] + next > limit
    )
      throw new Error(
        "Native " + counter.id + " budget exhausted for the approved scope",
      );
  }
}
