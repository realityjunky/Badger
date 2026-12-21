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
import type { WorkflowProtocol, WorkflowArtifactVersion } from "../types.js";
import { PHASE_RUNTIME_BUILD_ID } from "./versions.js";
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
    proofHash?: string;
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

function sealDigest(
  protocol: WorkflowProtocol,
  boundary: string,
  version: WorkflowArtifactVersion,
  base: string | null,
) {
  return canonicalHash({
    kind: "phase-seal",
    schemaVersion: 1,
    policy: canonicalHash(protocol.phaseHandoffs),
    boundary,
    base,
    versionId: version.id,
    producer: version.producer,
    contentHash: version.contentHash,
  });
}
function sealPath(hash: string) {
  if (!/^[a-f0-9]{64}$/u.test(hash)) throw Error("Invalid Phase seal digest");
  return ".badger/phase-seals/" + hash;
}
function sealedEvidence(
  runtime: WorkflowRuntimeState,
  version: WorkflowArtifactVersion,
  id: string,
) {
  const visit = runtime.visits.find(
    (item) => item.attemptId === version.producer.attemptId,
  );
  const outcome = visit?.outcomes.find(
    (item) =>
      item.actionId === version.producer.actionId &&
      item.status === "succeeded",
  );
  const seals = outcome?.evidence?.phaseSeals;
  if (!seals || typeof seals !== "object" || !Object.hasOwn(seals, id))
    throw Error("Missing native Phase seal");
  return (seals as Record<string, string>)[id];
}
export async function sealPhaseOutputs(
  runRoot: string,
  protocol: WorkflowProtocol,
  state: RunState,
  versions: readonly WorkflowArtifactVersion[],
  submission: WorkflowMachineSubmission,
) {
  const contract = protocol.phaseHandoffs!;
  const runtime = state.workflowRuntime!;
  const boundaries = contract.boundaries.filter(
    (item) => item.node === submission.nodeId,
  );
  if (!boundaries.length) return submission;
  const seals: Record<string, string> = {};
  let remaining = contract.intake.maxBytes;
  for (const boundary of boundaries) {
    const version = versions.find(
      (item) => item.artifactId === boundary.artifact,
    );
    if (
      !version ||
      version.producer.actionId !== submission.actionId ||
      version.producer.runId !== state.runId
    )
      throw Error("Required Phase slot is missing");
    const current = currentWorkflowArtifactVersions(runtime);
    const skipped = supersededWorkflowAttempts(runtime);
    for (const rule of boundary.requiredDecisions) {
      const receipt = runtime.decisionReceipts
        .filter(
          (item) =>
            item.decisionId === rule.decisionId && !skipped.has(item.attemptId),
        )
        .at(-1);
      requireProof(
        receipt?.choiceId === rule.choiceId &&
          receipt.scope?.artifacts.length &&
          receipt.scope.artifacts.every(
            (item) => current[item.id] === item.versionId,
          ),
        "source review is stale",
      );
    }
    let base: string | null = null;
    if (boundary.attachesTo) {
      const parent = contract.boundaries.find(
        (item) => item.id === boundary.attachesTo,
      )!;
      const selected = runtime.artifactVersions.find(
        (item) => item.id === current[parent.artifact],
      );
      if (!selected) throw Error("Missing base seal");
      base = sealedEvidence(runtime, selected, parent.id);
    }
    const digest = sealDigest(protocol, boundary.id, version, base);
    const relative = sealPath(digest);
    const { bytes } = await readProtectedProjectFile(
      version.receipt?.root?.path ?? runRoot,
      version.path,
      remaining,
      { label },
    );
    remaining -= bytes.length;
    requireProof(
      remaining >= 0 && sha256(bytes) === version.contentHash,
      "Phase slot changed before sealing",
    );
    await ensureProtectedProjectDirectory(runRoot, ".badger/phase-seals", {
      label,
    });
    const target = await inspectProtectedProjectPath(runRoot, relative, {
      label,
      expected: "file",
    });
    if (!target.exists)
      await atomicWriteContainedBytes(target.target, bytes, {
        containedRoot: runRoot,
        exclusive: true,
        mode: 0o600,
      });
    const saved = await readProtectedProjectFile(
      runRoot,
      relative,
      bytes.length,
      { label },
    );
    requireProof(saved.bytes.equals(bytes), "immutable seal mismatch");
    seals[boundary.id] = digest;
  }
  return {
    ...submission,
    evidence: { ...submission.evidence, phaseSeals: seals },
  };
}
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
      report.continuation.execution.runtimeBuildId !== PHASE_RUNTIME_BUILD_ID ||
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
    const attested = await host.attest(runId, report);
    const {
      registrationId,
      workflowId,
      publicationId,
      publishedHash,
      testRun,
    } = attested;
    const registration = {
      registrationId,
      workflowId,
      publicationId,
      publishedHash,
      testRun,
    };
    requireProof(
      [registrationId, workflowId, publicationId].every(
        (id) => typeof id === "string" && /^[A-Za-z0-9_.-]{1,200}$/u.test(id),
      ) &&
        /^[a-f0-9]{64}$/u.test(publishedHash) &&
        typeof testRun === "boolean",
      "invalid source registration",
    );
    const first = members[0]?.manifest.registration;
    requireProof(
      !first ||
        (first.workflowId === workflowId &&
          first.testRun === testRun &&
          first.publicationId === publicationId &&
          first.publishedHash === publishedHash),
      "incompatible source publication",
    );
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
    let baseSeal: string | null = null;
    for (const boundary of [...contract.boundaries].sort(
      (left, right) =>
        Number(!!left.attachesTo) - Number(!!right.attachesTo) ||
        (left.id < right.id ? -1 : 1),
    )) {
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
      const seal = sealedEvidence(runtime, version, boundary.id);
      const parent = boundary.attachesTo ? baseSeal : null;
      requireProof(
        seal === sealDigest(protocol, boundary.id, version, parent),
        "stale or conflicting seal",
      );
      if (!boundary.attachesTo) baseSeal = seal;
      const { bytes } = await readProtectedProjectFile(
        runRoot,
        sealPath(seal),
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
        seal,
        baseSeal: parent,
        mediaType: "application/json",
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
      kind: "workflow-handoff-bundle",
      ...(attested.proofHash ? { proofHash: attested.proofHash } : {}),
      bundleType: contract.intake.boundary,
      payloadVersion: 1,
      executionHash: canonicalHash(report.continuation.execution),
      completionHash: canonicalHash(report.events.at(-1)),
      registration,
      runId,
      revision: runtime.revision,
      protocolHash,
      packageHash: identity.packageHash,
      snapshotHash: identity.snapshotHash,
      terminalAction: outcome!.actionId,
      decisions: receipts.map((item) => canonicalHash(item)).sort(),
      checks: runtime.verificationReceipts
        .map((item) => canonicalHash(item))
        .sort(),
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
  const ordered = members.slice();
  const conflicts = contract.boundaries.flatMap((boundary) => {
    const variants = ordered.map(
      (member) =>
        member.manifest.slots.find((slot) => slot.boundary === boundary.id)
          ?.payloadHash ?? null,
    );
    return new Set(variants).size > 1
      ? [{ boundary: boundary.id, variants }]
      : [];
  });
  const reconciliation = {
    policy: "keep-distinct-v1",
    conflicts,
    orderedBundles: members.map((member) => member.bundleHash),
  };
  const previewHash = canonicalHash({
    entry: intake.id,
    protocolHash,
    location,
    roots: roots.sort((left, right) => (left.name < right.name ? -1 : 1)),
    summaries,
    policyHash: canonicalHash(contract),
  });
  return {
    preview: {
      previewHash,
      entryPointId: intake.id,
      sources: summaries,
      reconciliation,
    },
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
      reconciliation: inputs.preview.reconciliation,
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

export async function checkPhaseReconciliation(
  root: string,
  protocol: WorkflowProtocol,
  state: RunState,
  submission: WorkflowMachineSubmission,
) {
  const intake = protocol.phaseHandoffs!.intake;
  const runtime = state.workflowRuntime!;
  const current = currentWorkflowArtifactVersions(runtime);
  const version = runtime.artifactVersions.find(
    (item) => item.id === current[intake.artifact],
  );
  if (
    !version ||
    version.producer.runId !== state.runId ||
    version.producer.nodeId !== intake.firstNode
  )
    throw Error("Missing current admission producer");
  await validateWorkflowArtifactVersion(root, protocol, version);
  const visit = runtime.visits.find(
    (item) => item.attemptId === version.producer.attemptId,
  );
  const outcome = visit?.outcomes.find(
    (entry) =>
      entry.actionId === version.producer.actionId &&
      entry.status === "succeeded",
  );
  const proof = outcome?.evidence?.phaseAdmission as
    | {
        sha256: string;
        previewHash: string;
        reconciliation?: {
          conflicts: { boundary: string; variants: (string | null)[] }[];
        };
      }
    | undefined;
  if (
    !proof ||
    proof.sha256 !== version.contentHash ||
    proof.previewHash !== runtime.phaseStart?.previewHash
  )
    throw Error("Admission proof mismatch");
  const conflicts = proof.reconciliation?.conflicts ?? [];
  if (!conflicts.length) return;
  const expected = conflicts.map((item) => ({
    boundary: item.boundary,
    variants: item.variants,
    disposition: "keep-distinct",
  }));
  if (
    !submission.evidence?.phaseDispositions ||
    canonicalHash(submission.evidence.phaseDispositions) !==
      canonicalHash(expected)
  )
    throw Error(
      "Unresolved Phase reconciliation. Keep each conflicting variant distinct and resubmit the exact disposition list.",
    );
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
