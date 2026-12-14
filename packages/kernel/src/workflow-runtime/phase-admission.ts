import { promises as fs } from "node:fs";
import path from "node:path";
import type { RunState, WorkflowRuntimeState } from "../engine/types.js";
import { atomicWriteContainedBytes } from "../engine/contained-atomic-write.js";
import {
  ensureProtectedProjectDirectory,
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from "../engine/protected-project-path.js";
import { canonicalHash, canonicalJson, isWithin, sha256 } from "../util.js";
import type { WorkflowProtocol } from "../types.js";
import type {
  StandaloneWorkflowRunLocation,
  WorkflowRunReport,
  WorkflowMachineSubmission,
} from "./types.js";
import {
  currentWorkflowArtifactVersions,
  validateWorkflowArtifactVersion,
} from "./artifacts.js";
import { supersededWorkflowAttempts } from "./upstream-return.js";
import { workflowApprovalBlockers } from "./approval-requirements.js";

export interface PhaseHost {
  attest(
    sourceId: string,
    report: WorkflowRunReport,
  ): Promise<{
    registrationId: string;
    publicationId: string;
    publishedHash: string;
    workflowId: string;
    testRun: boolean;
  }>;
}

export interface PhasePreviewRequest {
  protocol: WorkflowProtocol;
  location: StandaloneWorkflowRunLocation;
  sources: string[];
  externalRoots?: Readonly<Record<string, string>>;
}

type LoadedSource = {
  state: RunState;
  runRoot: string;
  report: WorkflowRunReport;
};
type PhaseSourceLoader = (
  location: StandaloneWorkflowRunLocation,
) => Promise<LoadedSource>;
const label = "Workflow phase handoff";
const requireProof = (valid: unknown, message: string) => {
  if (!valid) throw new Error(`${label}: ${message}`);
};

export async function collectPhaseInputs(
  request: PhasePreviewRequest,
  protocolHash: string,
  host: PhaseHost | undefined,
  load: PhaseSourceLoader,
  preview: boolean,
) {
  const { protocol, location, sources, externalRoots } = request;
  const contract = protocol.phaseHandoffs;
  if (!contract || !host || location.kind !== "standalone")
    throw new Error("A connected phase-enabled installation is required");
  const { intake } = contract;
  requireProof(
    Array.isArray(sources) &&
      sources.length > 0 &&
      sources.length <= intake.maxSources &&
      new Set(sources).size === sources.length &&
      sources.every(
        (id) =>
          typeof id === "string" &&
          /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/u.test(id) &&
          id !== location.runId,
      ),
    "invalid or duplicate source selection",
  );
  const targetRoots = Object.entries(externalRoots ?? {});
  const roots = [];
  for (const [name, root] of targetRoots) {
    requireProof(
      path.isAbsolute(root) && (await fs.realpath(root)) === root,
      "unsafe output root",
    );
    const info = await fs.lstat(root, { bigint: true });
    requireProof(
      info.isDirectory() && (!preview || !(await fs.readdir(root)).length),
      "choose an empty output root",
    );
    roots.push({ name, root, dev: String(info.dev), ino: String(info.ino) });
  }
  const members = [];
  let remaining = intake.maxBytes;
  for (const runId of [...sources].sort()) {
    const { state, report, runRoot } = await load({ ...location, runId });
    const runtime = state.workflowRuntime;
    const identity = state.runtimeIdentity;
    if (
      !runtime ||
      !identity ||
      runtime.phaseStart?.entryPointId !== contract.fresh.id ||
      runtime.phaseStart.sources.length ||
      state.status !== "completed" ||
      state.runId !== runId ||
      identity.protocolHash !== protocolHash ||
      report.continuation.disposition !== "done" ||
      report.continuation.findings.length ||
      report.continuation.revision !== runtime.revision
    )
      throw new Error(
        "Ineligible source: require a completed fresh Run of this exact protocol",
      );
    for (const root of [runRoot, ...Object.values(runtime.externalRoots ?? {})])
      for (const output of roots)
        requireProof(
          !isWithin(root, output.root) && !isWithin(output.root, root),
          "overlapping roots",
        );
    const registration = await host.attest(runId, report);
    requireProof(
      !members.some(
        (member) =>
          member.manifest.registration.registrationId ===
          registration.registrationId,
      ),
      "duplicate registration",
    );
    const skipped = supersededWorkflowAttempts(runtime);
    const receipts = runtime.decisionReceipts.filter(
      (receipt) => !skipped.has(receipt.attemptId),
    );
    const last = runtime.visits.at(-1);
    const outcome = last?.outcomes.at(-1);
    requireProof(
      outcome?.status === "succeeded" &&
        contract.terminals.some(
          (end) =>
            last?.stepId === identity.nodeToStep[end.node] &&
            (end.choiceId
              ? receipts.some(
                  (item) =>
                    item.actionId === outcome.actionId &&
                    item.choiceId === end.choiceId,
                )
              : !!end.evidence && outcome.evidence?.[end.evidence] === true),
        ),
      "terminal outcome does not permit export",
    );
    const current = currentWorkflowArtifactVersions(runtime);
    const payload: Record<string, unknown> = {};
    const slots = [];
    for (const boundary of contract.boundaries) {
      const version = runtime.artifactVersions.find(
        (item) => item.id === current[boundary.artifact],
      );
      const visit = runtime.visits
        .slice()
        .reverse()
        .find(
          (item) =>
            item.stepId === identity.nodeToStep[boundary.node] &&
            !skipped.has(item.attemptId),
        );
      if (!visit && !version && boundary.attachesTo) continue;
      if (
        !version ||
        version.producer.nodeId !== boundary.node ||
        version.producer.attemptId !== visit?.attemptId ||
        version.producer.runId !== runId
      )
        throw new Error("Missing current sealed artifact");
      for (const rule of boundary.requiredDecisions) {
        const receipt = receipts
          .slice()
          .reverse()
          .find((item) => item.decisionId === rule.decisionId);
        requireProof(
          receipt?.choiceId === rule.choiceId &&
            receipt.resultingRevision <= version.producer.revision &&
            receipt.scope?.artifacts.length &&
            receipt.scope.artifacts.every(
              (item) => item.versionId === current[item.id],
            ),
          "missing current source permission",
        );
      }
      await validateWorkflowArtifactVersion(runRoot, protocol, version);
      const root = version.receipt?.root?.path ?? runRoot;
      const { bytes } = await readProtectedProjectFile(
        root,
        version.path,
        remaining,
        { label },
      );
      remaining -= bytes.length;
      requireProof(
        remaining >= 0 && sha256(bytes) === version.contentHash,
        "source content drift or size limit",
      );
      const text = new TextDecoder("utf-8", { fatal: true }).decode(bytes);
      const data = JSON.parse(text);
      const compact = text.replace(/"(?:[^"\\]|\\.)*"|\s+/gu, (token) =>
        token.startsWith('"') ? token : "",
      );
      requireProof(
        JSON.stringify(data) === compact,
        "ambiguous or lossy JSON seal",
      );
      payload[boundary.id] = data;
      slots.push({
        boundary: boundary.id,
        id: version.artifactId,
        versionId: version.id,
        producer: version.producer,
        contentHash: version.contentHash,
        payloadHash: canonicalHash(data),
        size: bytes.length,
      });
    }
    const manifest = {
      schemaVersion: 1,
      registration,
      runId,
      revision: runtime.revision,
      protocolHash,
      packageHash: identity.packageHash,
      snapshotHash: identity.snapshotHash,
      terminalAction: outcome!.actionId,
      decisions: receipts.map((item) => canonicalHash(item)),
      checks: runtime.verificationReceipts.map((item) => canonicalHash(item)),
      slots,
    };
    members.push({ manifest, bundleHash: canonicalHash(manifest), payload });
  }
  members.sort((left, right) => (left.bundleHash < right.bundleHash ? -1 : 1));
  const summaries = members.map(({ manifest, bundleHash }) => ({
    runId: manifest.runId,
    revision: manifest.revision,
    bundleHash,
    boundaries: manifest.slots.map((slot) => slot.boundary),
  }));
  const previewHash = canonicalHash({
    entry: intake.id,
    protocolHash,
    location,
    roots: roots.sort((left, right) => (left.name < right.name ? -1 : 1)),
    summaries,
  });
  return {
    preview: { previewHash, entryPointId: intake.id, sources: summaries },
    members,
  };
}

export async function materializeAdmission(
  runRoot: string,
  protocol: WorkflowProtocol,
  state: RunState,
  inputs: Awaited<ReturnType<typeof collectPhaseInputs>>,
  submission: WorkflowMachineSubmission,
) {
  const runtime = state.workflowRuntime!;
  const { intake } = protocol.phaseHandoffs!;
  requireProof(
    runtime.phaseStart?.previewHash === inputs.preview.previewHash,
    "selection or proof changed; request a new preview",
  );
  const slot = protocol.outputSchemas.flatMap((schema) =>
    schema.artifacts.filter(
      (item) => schema.id + "." + item.id === intake.artifact,
    ),
  )[0];
  const root = slot.root ? runtime.externalRoots![slot.root] : runRoot;
  const relative = slot.paths[0];
  const material = Buffer.from(
    canonicalJson({
      schemaVersion: 1,
      previewHash: inputs.preview.previewHash,
      runId: state.runId,
      attemptId: runtime.currentAttempt!.id,
      actionId: submission.actionId,
      revision: runtime.revision,
      members: inputs.members,
    }),
  );
  if (path.posix.dirname(relative) !== ".")
    await ensureProtectedProjectDirectory(root, path.posix.dirname(relative), {
      label,
    });
  const target = await inspectProtectedProjectPath(root, relative, {
    label,
    expected: "file",
  });
  if (!target.exists)
    await atomicWriteContainedBytes(target.target, material, {
      containedRoot: root,
      exclusive: true,
      mode: 0o600,
    });
  const { bytes } = await readProtectedProjectFile(
    root,
    relative,
    material.length,
    { label },
  );
  requireProof(bytes.equals(material), "conflicting admission file");
  return {
    ...submission,
    artifacts: { [intake.artifact]: relative },
    evidence: {
      phaseAdmission: { ...inputs.preview, sha256: sha256(material) },
    },
  };
}

export async function checkImportedReview(
  root: string,
  protocol: WorkflowProtocol,
  state: RunState,
  runtime: WorkflowRuntimeState,
) {
  const intake = protocol.phaseHandoffs!.intake;
  const review = protocol.nodes.find(
    (node) => node.id === intake.review,
  )!.decision!;
  const artifacts = review
    .scope!.artifacts!.filter((item) => item.required)
    .map((item) => item.id);
  const problems = await workflowApprovalBlockers(
    root,
    protocol,
    state.runtimeIdentity!.nodeToStep,
    intake.prepare,
    runtime,
    undefined,
    [{ decisionId: review.id, choiceId: intake.accept, artifacts }],
  );
  requireProof(!problems.length, problems.join("; "));
}
