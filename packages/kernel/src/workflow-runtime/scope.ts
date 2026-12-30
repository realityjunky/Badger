import type { RunState, WorkflowVisitState } from "../engine/types.js";
import type {
  WorkflowArtifactProducer,
  WorkflowDecisionScopeReference,
  WorkflowDecisionScopeSnapshot,
  WorkflowProtocol,
  WorkflowVerificationReceiptProposal,
} from "../types.js";
import { sha256, stableValue } from "../util.js";
import {
  currentWorkflowArtifactVersions,
  validateWorkflowArtifactVersion,
} from "./artifacts.js";
import {
  type EvidenceDeclaration,
  evidenceDeclarations,
  evidenceValue,
} from "./evidence.js";
import {
  captureWorkflowContentSnapshot,
  hashWorkflowContentSnapshot,
} from "./snapshots.js";

import { usesWorkflowContentSnapshots } from "./run-lock-flow.js";
import { isRecord, sameStableValue, verificationFailure } from "./shared.js";
import type { PreparedWorkflowSubmission } from "./submission.js";
import type { ResolvedWorkflowVerificationRequirement } from "./verification.js";

function workflowContentSnapshotBinding(state: RunState): string | null {
  const snapshots = state.workflowRuntime?.contentSnapshots ?? [];
  if (snapshots.length === 0) return null;
  const ordered = [...snapshots]
    .map((snapshot) => ({
      hash: snapshot.hash,
      path: snapshot.path,
      provider: snapshot.provider,
      complete: snapshot.complete,
    }))
    .sort((left, right) => left.hash.localeCompare(right.hash));
  if (ordered.length === 1) return ordered[0].hash;
  return sha256(JSON.stringify(stableValue(ordered)));
}

export async function currentWorkflowContentSnapshotBinding(
  prepared: PreparedWorkflowSubmission,
  state: RunState,
): Promise<string | null> {
  const profile = prepared.verified.identity.durabilityProfile;
  const policy = profile?.snapshotPolicy;
  if (!usesWorkflowContentSnapshots(profile) || !policy) {
    return workflowContentSnapshotBinding(state);
  }
  const references = state.workflowRuntime?.contentSnapshots ?? [];
  if (references.length !== 1) {
    throw new Error(
      verificationFailure(
        "content snapshot binding is unavailable or ambiguous",
      ),
    );
  }
  let current;
  try {
    current = await captureWorkflowContentSnapshot({
      root: prepared.location.contentSnapshotRoot,
      policy,
    });
  } catch (error) {
    throw new Error(
      verificationFailure(
        `content snapshot could not be recaptured: ${error instanceof Error ? error.message : String(error)}`,
      ),
    );
  }
  const currentHash = hashWorkflowContentSnapshot(current);
  if (currentHash !== references[0].hash) {
    throw new Error(
      verificationFailure(`content snapshot is stale: ${references[0].hash}`),
    );
  }
  if (!current.complete) {
    throw new Error(verificationFailure("content snapshot is incomplete"));
  }
  return currentHash;
}

export function workflowArtifactDeclaration(
  protocol: WorkflowProtocol,
  requested: string,
): { id: string; schemaId: string } {
  const declarations = protocol.outputSchemas.flatMap((schema) =>
    schema.artifacts.map((artifact) => ({
      id: `${schema.id}.${artifact.id}`,
      shortId: artifact.id,
      schemaId: schema.id,
    })),
  );
  const exact = declarations.find(
    (declaration) => declaration.id === requested,
  );
  if (exact) return exact;
  const matches = declarations.filter(
    (declaration) => declaration.shortId === requested,
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(
      verificationFailure(
        `artifact scope requires a schema-qualified id: ${requested}`,
      ),
    );
  }
  throw new Error(
    verificationFailure(`artifact scope is not declared: ${requested}`),
  );
}

export function workflowEvidenceDeclaration(
  protocol: WorkflowProtocol,
  requested: string,
): EvidenceDeclaration {
  const declarations = evidenceDeclarations(protocol);
  const exact = declarations.find(
    (declaration) => declaration.id === requested,
  );
  if (exact) return exact;
  const matches = declarations.filter(
    (declaration) => declaration.evidenceId === requested,
  );
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    throw new Error(
      verificationFailure(
        `evidence scope requires a schema-qualified id: ${requested}`,
      ),
    );
  }
  throw new Error(
    verificationFailure(`evidence scope is not declared: ${requested}`),
  );
}

export function workflowOutcomeRevision(
  state: RunState,
  attemptId: string,
  actionId: string,
): number {
  let revision = 0;
  for (const visit of state.workflowRuntime?.visits ?? []) {
    for (const outcome of visit.outcomes) {
      if (visit.attemptId === attemptId && outcome.actionId === actionId) {
        return revision;
      }
      revision += 1;
    }
  }
  throw new Error(
    verificationFailure(`evidence producer is not accepted: ${actionId}`),
  );
}

export function workflowEvidenceReference(
  state: RunState,
  declaration: EvidenceDeclaration,
  visit: WorkflowVisitState,
  actionId: string,
  value: unknown,
  required: boolean,
): WorkflowDecisionScopeReference {
  const nodeId = Object.entries(state.runtimeIdentity?.nodeToStep ?? []).find(
    ([, stepId]) => stepId === visit.stepId,
  )?.[0];
  if (!nodeId) {
    throw new Error(
      verificationFailure(`evidence producer Node is unknown: ${visit.stepId}`),
    );
  }
  const producer: WorkflowArtifactProducer = {
    runId: state.runId,
    nodeId,
    cycleId: visit.cycleId,
    attemptId: visit.attemptId,
    actionId,
    revision: workflowOutcomeRevision(state, visit.attemptId, actionId),
  };
  const hash = sha256(JSON.stringify(stableValue(value)) ?? "undefined");
  return {
    id: declaration.id,
    required,
    versionId: `evidence-version-${sha256(
      JSON.stringify(
        stableValue({ evidenceId: declaration.id, hash, producer }),
      ),
    ).slice(0, 24)}`,
    contentHash: hash,
    producer,
  };
}

function currentWorkflowEvidenceReference(
  protocol: WorkflowProtocol,
  state: RunState,
  requested: string,
  required: boolean,
): WorkflowDecisionScopeReference | undefined {
  const declaration = workflowEvidenceDeclaration(protocol, requested);
  const nodeByStep = new Map(
    Object.entries(state.runtimeIdentity?.nodeToStep ?? {}).map(
      ([nodeId, stepId]) => [stepId, nodeId],
    ),
  );
  for (const visit of [...(state.workflowRuntime?.visits ?? [])].reverse()) {
    const nodeId = nodeByStep.get(visit.stepId);
    if (!nodeId) continue;
    const node = protocol.nodes.find((candidate) => candidate.id === nodeId);
    if (
      !node?.outputSchemas.some((schemaId) => schemaId === declaration.schemaId)
    ) {
      continue;
    }
    for (const outcome of [...visit.outcomes].reverse()) {
      if (outcome.status !== "succeeded") continue;
      const value = evidenceValue(outcome.evidence, declaration);
      if (!value.found) continue;
      return workflowEvidenceReference(
        state,
        declaration,
        visit,
        outcome.actionId,
        value.value,
        required,
      );
    }
  }
  return undefined;
}

function sortWorkflowScope(
  scope: WorkflowDecisionScopeSnapshot,
): WorkflowDecisionScopeSnapshot {
  return {
    artifacts: [...scope.artifacts].sort((left, right) =>
      `${left.id}\u0000${left.versionId}`.localeCompare(
        `${right.id}\u0000${right.versionId}`,
      ),
    ),
    evidence: [...scope.evidence].sort((left, right) =>
      `${left.id}\u0000${left.versionId}`.localeCompare(
        `${right.id}\u0000${right.versionId}`,
      ),
    ),
  };
}

export async function captureWorkflowVerificationScope(
  prepared: PreparedWorkflowSubmission,
  requirement: ResolvedWorkflowVerificationRequirement,
  state: RunState,
): Promise<WorkflowDecisionScopeSnapshot> {
  const protocol = prepared.verified.package.runtime!.protocol;
  const runtime = state.workflowRuntime;
  if (!runtime) {
    throw new Error(verificationFailure("scope requires revisioned Run state"));
  }
  const artifactVersions = new Map(
    runtime.artifactVersions.map((version) => [version.id, version]),
  );
  const currentArtifacts = currentWorkflowArtifactVersions(runtime);
  const artifacts: WorkflowDecisionScopeReference[] = [];
  for (const entry of requirement.scope.artifacts) {
    const declaration = workflowArtifactDeclaration(protocol, entry.id);
    const versionId = currentArtifacts[declaration.id];
    const version = versionId ? artifactVersions.get(versionId) : undefined;
    if (!version) {
      if (entry.required) {
        throw new Error(
          verificationFailure(
            `required artifact scope is unavailable: ${declaration.id}`,
          ),
        );
      }
      continue;
    }
    try {
      await validateWorkflowArtifactVersion(
        prepared.location.runRoot,
        protocol,
        version,
      );
    } catch (error) {
      throw new Error(
        verificationFailure(
          `artifact scope is stale: ${declaration.id} (${error instanceof Error ? error.message : String(error)})`,
        ),
      );
    }
    artifacts.push({
      id: declaration.id,
      required: entry.required,
      versionId: version.id,
      contentHash: version.contentHash,
      producer: structuredClone(version.producer),
    });
  }
  const evidence: WorkflowDecisionScopeReference[] = [];
  for (const entry of requirement.scope.evidence) {
    const declaration = workflowEvidenceDeclaration(protocol, entry.id);
    const reference = currentWorkflowEvidenceReference(
      protocol,
      state,
      declaration.id,
      entry.required,
    );
    if (!reference) {
      if (entry.required) {
        throw new Error(
          verificationFailure(
            `required evidence scope is unavailable: ${declaration.id}`,
          ),
        );
      }
      continue;
    }
    evidence.push(reference);
  }
  return sortWorkflowScope({ artifacts, evidence });
}

export function workflowScopeHash(
  scope: WorkflowDecisionScopeSnapshot,
): string {
  return sha256(JSON.stringify(stableValue(sortWorkflowScope(scope))));
}

export function workflowScopeSelectionMatches(
  expected: WorkflowDecisionScopeSnapshot,
  submitted: WorkflowVerificationReceiptProposal["scope"],
): void {
  if (submitted === undefined) return;
  if (!isRecord(submitted)) {
    throw new Error(verificationFailure("proposal scope must be an object"));
  }
  const unknown = Object.keys(submitted).find(
    (key) => key !== "artifacts" && key !== "evidence",
  );
  if (unknown)
    throw new Error(
      verificationFailure(`proposal scope has unknown field: ${unknown}`),
    );
  const validate = (kind: "artifacts" | "evidence"): void => {
    const rawValues = submitted[kind];
    if (rawValues !== undefined && !Array.isArray(rawValues)) {
      throw new Error(
        verificationFailure(`proposal ${kind} scope must be an array`),
      );
    }
    const values = rawValues ?? [];
    if (values.length > 64) {
      throw new Error(
        verificationFailure(`proposal ${kind} scope is outside its bound`),
      );
    }
    const seen = new Set<string>();
    for (const value of values) {
      if (!isRecord(value))
        throw new Error(
          verificationFailure(
            `proposal ${kind} scope contains an invalid reference`,
          ),
        );
      const unknownReference = Object.keys(value).find(
        (key) =>
          !["id", "required", "versionId", "contentHash", "producer"].includes(
            key,
          ),
      );
      if (unknownReference) {
        throw new Error(
          verificationFailure(
            `proposal ${kind} scope has unknown field: ${unknownReference}`,
          ),
        );
      }
      const key = `${value.id}\u0000${value.versionId}`;
      if (seen.has(key))
        throw new Error(
          verificationFailure(
            `proposal ${kind} scope contains a duplicate reference`,
          ),
        );
      seen.add(key);
      const reference = expected[kind].find(
        (candidate) =>
          candidate.id === value.id && candidate.versionId === value.versionId,
      );
      if (
        !reference ||
        value.contentHash !== reference.contentHash ||
        (value.required !== undefined &&
          value.required !== reference.required) ||
        (value.producer !== undefined &&
          !sameStableValue(value.producer, reference.producer))
      ) {
        throw new Error(
          verificationFailure(`${kind} scope does not match the current scope`),
        );
      }
    }
    for (const reference of expected[kind]) {
      if (
        reference.required &&
        !values.some((value) => isRecord(value) && value.id === reference.id)
      ) {
        throw new Error(
          verificationFailure(
            `required ${kind} scope is missing: ${reference.id}`,
          ),
        );
      }
    }
  };
  validate("artifacts");
  validate("evidence");
}
