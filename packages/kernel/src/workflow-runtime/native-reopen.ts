import path from "node:path";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { atomicWriteContainedText } from "../engine/contained-atomic-write.js";
import {
  ensureProtectedProjectDirectory,
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from "../engine/protected-project-path.js";
import { hashSkillSource } from "../skill/identity.js";
import type { RunState } from "../engine/types.js";
import type {
  NodeProtocol,
  WorkflowArtifactVersion,
  WorkflowProtocol,
} from "../types.js";
import { canonicalHash } from "../util.js";
import { validateWorkflowArtifactVersion } from "./artifacts.js";

const runProgram = promisify(execFile);

function binding(state: RunState, node: NodeProtocol) {
  if (!node.nativeReopen) return;
  const runtime = state.workflowRuntime;
  const attempt = runtime?.currentAttempt;
  if (!runtime || !attempt) return;
  const previous = runtime.visits.find(
    (visit) => visit.visitOrdinal === attempt.visitOrdinal - 1,
  );
  return runtime.decisionReceipts.find(
    (receipt) =>
      receipt.attemptId === previous?.attemptId &&
      receipt.upstreamReturn?.destination === node.id,
  );
}

function savedPath(actionId: string) {
  return ".badger/upstream-native/" + canonicalHash(actionId) + ".json";
}

async function readEntry(root: string, leaf: string) {
  try {
    return JSON.parse(
      (
        await readProtectedProjectFile(root, leaf, 1024 * 1024, {
          label: "Native reopen receipt",
        })
      ).bytes.toString("utf8"),
    );
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

export async function nativeReopenBlocker(
  root: string,
  state: RunState,
  node: NodeProtocol,
  versions: readonly WorkflowArtifactVersion[] = [],
) {
  const receipt = binding(state, node);
  if (!receipt) return;
  const saved = await readEntry(root, savedPath(receipt.actionId));
  if (
    saved?.state !== "applied" ||
    saved.authorization !== canonicalHash(receipt)
  )
    return "Apply the scoped native reopen before completing " + node.id;
  for (const id of node.nativeReopen?.fixedArtifacts ?? []) {
    const original = receipt.scope?.artifacts.find(
      (reference) => reference.id === id,
    );
    const updated = versions.find((version) => version.artifactId === id);
    if (!original || updated?.contentHash !== original.contentHash)
      return "A changed fixed input requires a new episode: " + id;
  }
}

export async function applyNativeReopen(
  root: string,
  state: RunState,
  protocol: WorkflowProtocol,
  packageRoot: string,
  interpreter: string,
) {
  const node = protocol.nodes.find(
    (candidate) =>
      state.runtimeIdentity?.nodeToStep[candidate.id] === state.currentStep,
  );
  const receipt = node && binding(state, node);
  const native = node?.nativeReopen;
  if (!receipt || !native || !state.pending)
    throw new Error("No authorized native reopen for this action");
  const episode = state.workflowRuntime!.externalRoots?.[native.root];
  if (!episode) throw new Error("Missing bound native episode directory");
  const sourceRoot = path.join(packageRoot, "sources", native.skillHash);
  const source = await inspectProtectedProjectPath(
    packageRoot,
    "sources/" + native.skillHash + "/" + native.entrypoint,
    { expected: "file", label: "Pinned native reopen entry" },
  );
  if (
    !source.exists ||
    (await hashSkillSource(sourceRoot)) !== native.skillHash
  )
    throw new Error("The native reopen Skill differs from its reviewed pin");
  const directory = ".badger/upstream-native",
    leaf = savedPath(receipt.actionId);
  await ensureProtectedProjectDirectory(root, directory, {
    label: "Native reopen receipts",
  });
  const authorization = canonicalHash(receipt);
  const previous = await readEntry(root, leaf);
  if (previous && previous.authorization !== authorization)
    throw new Error("Native reopen authorization changed");
  if (previous?.state === "applied") return previous;
  const observe = async () => {
    const settings = JSON.parse(
      (
        await readProtectedProjectFile(
          episode,
          native.settings.path,
          4 * 1024 * 1024,
          { label: "Native run settings" },
        )
      ).bytes.toString("utf8"),
    );
    if (
      !settings.stages ||
      typeof settings.stages !== "object" ||
      Array.isArray(settings.stages)
    )
      throw new Error("Missing native stage dispositions");
    const present = [];
    for (const filename of native.absentPaths) {
      const inspected = await inspectProtectedProjectPath(episode, filename, {
        label: "Native stage result",
      });
      if (inspected.exists) present.push(filename);
    }
    const flags = native.settings.flags.filter((key) =>
      Object.hasOwn(settings.stages, key),
    );
    return { present, flags };
  };
  const current = await observe();
  if (!previous || current.present.length || current.flags.length) {
    for (const reference of receipt.scope?.artifacts ?? []) {
      const version = state.workflowRuntime!.artifactVersions.find(
        (item) => item.id === reference.versionId,
      );
      if (!version || version.contentHash !== reference.contentHash)
        throw new Error("Missing approved native reopen evidence");
      await validateWorkflowArtifactVersion(root, protocol, version);
    }
  }
  const save = (result: object) =>
    atomicWriteContainedText(
      path.join(root, leaf),
      JSON.stringify(result) + "\n",
      { containedRoot: root, mode: 0o600 },
    );
  if (current.present.length || current.flags.length) {
    if (previous && previous.before !== canonicalHash(current))
      throw new Error(
        "The interrupted native reopen partially changed the episode. Reconcile its saved native history before continuing.",
      );
    await save({
      state: "pending",
      authorization,
      before: canonicalHash(current),
    });
    await runProgram(
      interpreter,
      ["-B", source.target, "reopen", "--run", episode],
      { cwd: episode, timeout: 120000, maxBuffer: 1024 * 1024 },
    );
    const after = await observe();
    if (after.present.length || after.flags.length)
      throw new Error(
        "Native reopen left active results or stage dispositions",
      );
  }
  const result = {
    state: "applied",
    authorization,
    runId: state.runId,
    nodeId: node.id,
    actionId: receipt.actionId,
    attemptId: state.workflowRuntime!.currentAttempt!.id,
    skillHash: native.skillHash,
  };
  await save(result);
  return result;
}
