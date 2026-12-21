import { z } from "zod";
import { canonicalHash as hash, sha256, stableValue } from "./util.js";
import { evidenceValue } from "./workflow-runtime/evidence.js";
import type { WorkflowStateProjection } from "./workflow-runtime/types.js";
import type { HumanDecision } from "./workflow-runtime/human-decision.js";
import type { WorkflowVerificationArtifactReference } from "./types.js";
import {
  evidenceId,
  provenanceIndex,
  provenanceLimits,
  type EvidenceObservation,
} from "./provenance.js";

const digest = z.string().regex(/^[0-9a-f]{64}$/u);
const admission = z.object({
  previewHash: digest,
  sha256: digest,
  sources: z
    .array(
      z.object({
        revision: z.number().int().nonnegative(),
        bundleHash: digest,
      }),
    )
    .min(1)
    .max(provenanceLimits.parents),
});
type Projection = WorkflowStateProjection;
type Context = {
  execution: Projection["execution"];
  runId: string;
  incomplete?: boolean;
  decisions?: readonly HumanDecision[];
};

export function runProvenance(state: Projection, context: Context = state) {
  const observations: EvidenceObservation[] = [];
  const registeredExecution = hash(context.execution);
  const execution = hash(state.execution);
  const policyRevision = hash([
    state.execution.protocolHash,
    state.execution.durabilityProfile ?? null,
  ]);
  const scope = hash([state.runId, execution]);
  const id = (kind: EvidenceObservation["payload"]["kind"], key: unknown) =>
    evidenceId(kind, scope, key);
  const superseded = new Set(
    state.decisionReceipts.flatMap(
      (record) => record.upstreamReturn?.supersededAttempts ?? [],
    ),
  );
  const latestAttempts = new Map(
    state.visits
      .filter((visit) => !superseded.has(visit.attemptId))
      .map((visit) => [visit.stepId, visit.attemptId]),
  );
  if (state.currentNode && state.attemptId)
    latestAttempts.set(
      state.execution.nodeToStep[state.currentNode] ?? state.currentNode,
      state.attemptId,
    );
  const incomplete = !!(state.snapshotCompacted || context.incomplete);
  function currentAttempt(
    entry: EvidenceObservation,
    nodeId: string,
    attemptId: string,
  ) {
    const observed = latestAttempts.get(
      state.execution.nodeToStep[nodeId] ?? nodeId,
    );
    if (observed)
      entry.checks.push({
        predicate: "attempt",
        expected: hash(attemptId),
        observed: hash(observed),
      });
  }
  const base = (
    producer: unknown,
    attempt?: string,
  ): Pick<
    EvidenceObservation,
    "execution" | "policyRevision" | "checks" | "producer" | "reasons"
  > => ({
    producer: hash(producer),
    execution,
    policyRevision,
    checks: [
      {
        predicate: "execution",
        expected: execution,
        observed: registeredExecution,
      },
      {
        predicate: "input",
        expected: hash(state.runId),
        observed: hash(context.runId),
      },
      ...(attempt
        ? [
            {
              predicate: "attempt" as const,
              expected: hash(attempt),
              observed: superseded.has(attempt) ? null : hash(attempt),
            },
          ]
        : []),
    ],
    reasons: incomplete ? ["incomplete"] : [],
  });
  const versions = new Map(
    state.artifactVersions.map((version) => [version.id, version]),
  );
  function references(
    entry: EvidenceObservation,
    refs: WorkflowVerificationArtifactReference[],
  ) {
    for (const ref of refs) {
      const version = versions.get(ref.versionId);
      entry.parents.push(id("artifact", ref.versionId));
      entry.inputs.push(ref.contentHash);
      entry.checks.push(
        {
          predicate: "producer",
          expected: hash(ref.producer),
          observed: version ? hash(version.producer) : null,
        },
        {
          predicate: "input",
          expected: hash([ref.artifactId, ref.contentHash]),
          observed: version
            ? hash([version.artifactId, version.contentHash])
            : null,
        },
      );
    }
  }
  const admissions = new Map<string, string>();
  const outcomes = new Map<
    string,
    Projection["visits"][number]["outcomes"][number]
  >();
  const producers = new Map<string, string>();
  const nodes = new Map(
    Object.entries(state.execution.nodeToStep).map(([node, step]) => [
      step,
      node,
    ]),
  );
  let revision = 0;
  for (const visit of state.visits)
    for (const outcome of visit.outcomes) {
      producers.set(
        outcome.actionId,
        hash({
          runId: state.runId,
          nodeId: nodes.get(visit.stepId) ?? visit.stepId,
          cycleId: visit.cycleId,
          attemptId: visit.attemptId,
          actionId: outcome.actionId,
          revision: revision++,
        }),
      );
      outcomes.set(outcome.actionId, outcome);
      if (outcome.evidence?.phaseAdmission === undefined) continue;
      const parsed = admission.safeParse(outcome.evidence.phaseAdmission);
      admissions.set(outcome.actionId, id("admission", outcome.actionId));
      if (!parsed.success) continue;
      const { previewHash, sha256, sources } = parsed.data;
      const producer = base(outcome.actionId, visit.attemptId);
      const parents = sources.map((source) => id("handoff", source.bundleHash));
      for (const source of sources)
        observations.push({
          ...producer,
          id: id("handoff", source.bundleHash),
          subject: source.bundleHash,
          inputs: [],
          outputs: [source.bundleHash],
          parents: [],
          createdAt: null,
          payload: { kind: "handoff", revision: source.revision },
        });
      const key = id("admission", outcome.actionId);

      observations.push({
        ...producer,
        id: key,
        subject: scope,
        inputs: [previewHash, ...sources.map((source) => source.bundleHash)],
        outputs: [sha256],
        parents,
        createdAt: null,
        payload: { kind: "admission", sources: sources.length },
      });
    }
  for (const snapshot of state.contentSnapshots)
    observations.push({
      ...base(snapshot.provider),
      id: id("snapshot", snapshot.hash),
      subject: scope,
      inputs: [],
      outputs: [snapshot.hash],
      parents: [],
      createdAt: null,
      payload: { kind: "snapshot", complete: snapshot.complete },
      ...(!snapshot.complete ? { reasons: ["incomplete" as const] } : {}),
    });
  const receipts = new Set<string>();
  for (const version of state.artifactVersions) {
    const { producer, receipt } = version;
    const parent = admissions.get(producer.actionId);
    const entry: EvidenceObservation = {
      ...base(producer, producer.attemptId),
      id: id("artifact", version.id),
      subject: hash(version.artifactId),
      inputs: [execution],
      outputs: [version.contentHash, ...(receipt ? [receipt.sha256] : [])],
      parents: parent ? [parent] : [],
      createdAt: version.timestamp,
      payload: {
        kind: "artifact",
        version: hash(version.id),
        attempt: hash(producer.attemptId),
        receipt: !!receipt,
      },
    };
    entry.checks.push(
      {
        predicate: "version",
        expected: hash(version.id),
        observed: hash(
          state.currentArtifactVersions[version.artifactId] ?? null,
        ),
      },
      {
        predicate: "producer",
        expected: hash(state.runId),
        observed: hash(producer.runId),
      },
    );
    if (receipt) {
      receipts.add(hash(receipt));
      entry.checks.push({
        predicate: "producer",
        expected: hash([producer, version.artifactId]),
        observed: hash([receipt.producer, receipt.artifactId]),
      });
    }
    observations.push(entry);
  }
  for (const receipt of state.artifactReceipts) {
    if (receipts.has(hash(receipt))) continue;
    const { producer } = receipt;
    observations.push({
      ...base(producer, producer.attemptId),
      id: id("artifact", hash(receipt)),
      subject: hash(receipt.artifactId),
      inputs: [execution],
      outputs: [receipt.sha256],
      parents: [],
      createdAt: null,
      reasons: ["incomplete"],
      payload: {
        kind: "artifact",
        version: null,
        attempt: hash(producer.attemptId),
        receipt: true,
      },
    });
  }
  for (const receipt of state.verificationReceipts) {
    const entry: EvidenceObservation = {
      ...base(
        [receipt.provider, receipt.verifierSubject, receipt.actionId],
        receipt.attemptId,
      ),
      id: id("verification", receipt.receiptId),
      subject: hash(receipt.requirementId),
      inputs: [receipt.scopeHash, receipt.evidenceHash],
      outputs: [receipt.receiptHash],
      createdAt: receipt.issuedAt,
      parents: receipt.contentSnapshotHash
        ? [id("snapshot", receipt.contentSnapshotHash)]
        : [],
      payload: {
        kind: "verification",
        attempt: hash(receipt.attemptId),
        scope: receipt.scopeHash,
        status: receipt.status,
      },
    };
    entry.checks.push(
      {
        predicate: "execution",
        expected: hash(receipt.execution),
        observed: execution,
      },
      {
        predicate: "policy",
        expected: receipt.protocolHash,
        observed: state.execution.protocolHash,
      },
      {
        predicate: "input",
        expected: hash([
          receipt.runId,
          receipt.packageHash,
          receipt.snapshotHash,
        ]),
        observed: hash([
          state.runId,
          state.execution.packageHash,
          state.execution.snapshotHash,
        ]),
      },
    );
    currentAttempt(entry, receipt.nodeId, receipt.attemptId);
    references(entry, receipt.candidateArtifacts);
    observations.push(entry);
  }
  const attestations = new Map<string, string>();
  for (const decision of context.decisions ?? []) {
    const { target, attestation } = decision;
    if (target.kind !== "run" || target.runId !== state.runId) continue;
    const key = id("attestation", attestation.hash);
    attestations.set(
      hash([target.actionId, target.revision, hash(target.execution)]),
      key,
    );
    observations.push({
      ...base(attestation.actorId, target.attemptId ?? undefined),
      id: key,
      subject: hash(target.actionId),
      policyRevision: hash(decision.policyRevision),
      inputs: [decision.bindingHash, decision.confirmationHash],
      outputs: [attestation.hash],
      parents: [],
      createdAt: attestation.acceptedAt,
      payload: { kind: "attestation", revision: target.revision },
    });
  }
  const seen = new Set<string>();
  for (const receipt of state.decisionReceipts) {
    const attestation = attestations.get(
      hash([receipt.actionId, receipt.revision, execution]),
    );
    const entry: EvidenceObservation = {
      ...base([receipt.reviewer, receipt.actionId], receipt.attemptId),
      id: id("decision", [receipt.actionId, receipt.revision]),
      subject: hash(receipt.decisionId),
      inputs: [receipt.protocolHash, receipt.packageHash, receipt.snapshotHash],
      outputs: [hash(receipt)],
      createdAt: receipt.timestamp,
      parents: [
        ...(attestation ? [attestation] : []),
        ...(receipt.verificationReceiptIds ?? []).map((key) =>
          id("verification", key),
        ),
      ],
      payload: {
        kind: "decision",
        attempt: hash(receipt.attemptId),
        revision: receipt.revision,
      },
    };
    entry.checks.push({
      predicate: "execution",
      expected: hash([receipt.runId, ...entry.inputs]),
      observed: hash([
        state.runId,
        state.execution.protocolHash,
        state.execution.packageHash,
        state.execution.snapshotHash,
      ]),
    });
    currentAttempt(entry, receipt.nodeId, receipt.attemptId);
    for (const ref of receipt.scope?.artifacts ?? [])
      currentAttempt(entry, ref.producer.nodeId, ref.producer.attemptId);
    references(
      entry,
      (receipt.scope?.artifacts ?? []).map((ref) => ({
        ...ref,
        artifactId: ref.id,
      })),
    );
    for (const ref of receipt.scope?.evidence ?? []) {
      const key = id("outcome", [ref.id, ref.versionId]);
      entry.parents.push(key);
      entry.inputs.push(ref.contentHash);
      const fingerprint = hash([
        ref.id,
        ref.versionId,
        ref.producer,
        ref.contentHash,
      ]);
      if (seen.has(fingerprint)) continue;
      seen.add(fingerprint);
      const outcome = outcomes.get(ref.producer.actionId);
      const bound = base(ref.producer, ref.producer.attemptId);
      const separator = ref.id.lastIndexOf(".");
      const value = evidenceValue(outcome?.evidence, {
        id: ref.id,
        schemaId: ref.id.slice(0, separator),
        evidenceId: ref.id.slice(separator + 1),
      });
      if (!value.found) bound.reasons.push("incomplete");
      else
        bound.checks.push({
          predicate: "input",
          expected: ref.contentHash,
          observed: sha256(
            JSON.stringify(stableValue(value.value)) ?? "undefined",
          ),
        });
      bound.checks.push({
        predicate: "producer",
        expected: hash(ref.producer),
        observed: producers.get(ref.producer.actionId) ?? null,
      });
      observations.push({
        ...bound,
        id: key,
        subject: hash(ref.id),
        inputs: [execution],
        outputs: [ref.contentHash],
        parents: (outcome?.verificationReceiptIds ?? []).map((value) =>
          id("verification", value),
        ),
        createdAt: null,
        payload: { kind: "outcome", attempt: hash(ref.producer.attemptId) },
      });
    }
    observations.push(entry);
  }
  return provenanceIndex(observations, incomplete);
}
