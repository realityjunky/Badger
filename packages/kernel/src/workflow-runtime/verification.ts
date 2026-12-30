import type { PrepareOutcomeMutation } from "../engine/manual-run.js";
import type { WorkflowArtifactMutation } from "../engine/runtime-types.js";
import type { RunState } from "../engine/types.js";
import { readSkillSnapshot } from "../skill-runtime/snapshot.js";
import type {
  NodeProtocol,
  WorkflowDecisionScopeSnapshot,
  WorkflowDurabilityProfile,
  WorkflowVerificationKind,
  WorkflowVerificationReceipt,
  WorkflowVerificationReceiptProposal,
  WorkflowVerificationReceiptReference,
} from "../types.js";
import { sha256, stableValue } from "../util.js";
import { validateWorkflowArtifactVersion } from "./artifacts.js";
import { assertRuntimeCompatibility } from "./compatibility.js";
import { checkLocalEvidence } from "./completion.js";
import { evidenceValue } from "./evidence.js";
import { withCheckedLocalModule } from "./local-checker.js";
import { resolveWorkflowRunLocation } from "./location.js";
import { isWorkflowRepairAction } from "./repair.js";
import { assertReturnBudget } from "./return-evidence.js";
import type {
  WorkflowExecutionIdentity,
  WorkflowMachineSubmission,
  WorkflowRunTarget,
  WorkflowSubmission,
} from "./types.js";
import {
  assertWorkflowVerifierSignature,
  createWorkflowVerificationReceipt,
  normalizeWorkflowVerificationProposal,
  readWorkflowVerificationReceipt,
  stageWorkflowVerificationReceipt,
  validateWorkflowVerificationRequirement,
  workflowVerificationKinds,
  workflowVerificationReceiptReference,
} from "./verification-receipts.js";

import {
  continuationFromVerifiedRun,
  verifyStoredRun,
} from "./run-verification.js";
import {
  captureWorkflowVerificationScope,
  currentWorkflowContentSnapshotBinding,
  workflowArtifactDeclaration,
  workflowEvidenceDeclaration,
  workflowEvidenceReference,
  workflowOutcomeRevision,
  workflowScopeHash,
  workflowScopeSelectionMatches,
} from "./scope.js";
import {
  isDecisionSubmission,
  isRecord,
  sameExecutionIdentity,
  sameStableValue,
  verificationFailure,
} from "./shared.js";
import {
  returnCheckpointFor,
  workflowStateWithArtifactMutation,
} from "./submission.js";
import type { PreparedWorkflowSubmission } from "./submission.js";

const VERIFICATION_SUBMISSION_KEYS = new Set([
  "proposals",
  "receiptIds",
  "receipts",
]);

export interface ResolvedWorkflowVerificationRequirement {
  id: string;
  role: string;
  kinds: WorkflowVerificationKind[];
  scope: {
    artifacts: Array<{ id: string; required: boolean }>;
    evidence: Array<{ id: string; required: boolean }>;
  };
  requireContentSnapshot: boolean;
  verifierPin?: import("../types.js").WorkflowVerifierPin;
  localChecker?: import("../types.js").WorkflowLocalChecker;
}

interface NormalizedVerificationSubmission {
  proposals: unknown[];
  receiptIds: string[];
}

function verificationRequirements(
  node: NodeProtocol | undefined,
): ResolvedWorkflowVerificationRequirement[] {
  if (!node) return [];
  const result: ResolvedWorkflowVerificationRequirement[] = [];
  const ids = new Set<string>();
  for (const guardrail of node.guardrails) {
    if (!guardrail.verification) continue;
    validateWorkflowVerificationRequirement(
      guardrail.verification,
      `Workflow verification requirement for ${node.id}.${guardrail.id}`,
    );
    const requirement = guardrail.verification;
    const id = requirement.id ?? guardrail.id;
    if (ids.has(id)) {
      throw new Error(`Workflow verification requirement is duplicated: ${id}`);
    }
    ids.add(id);
    result.push({
      id,
      role: requirement.role,
      kinds: workflowVerificationKinds(requirement),
      scope: {
        artifacts: (requirement.scope?.artifacts ?? []).map((entry) => ({
          id: entry.id,
          required: entry.required === true,
        })),
        evidence: (requirement.scope?.evidence ?? []).map((entry) => ({
          id: entry.id,
          required: entry.required === true,
        })),
      },
      requireContentSnapshot: requirement.requireContentSnapshot === true,
      verifierPin: requirement.verifierPin,
      localChecker: requirement.localChecker,
    });
  }
  return result;
}

export function normalizedVerificationSubmission(
  submission: WorkflowSubmission,
): NormalizedVerificationSubmission {
  const proposals: unknown[] = [];
  const receiptIds: string[] = [];
  const addReceiptEntry = (entry: unknown, label: string): void => {
    if (typeof entry === "string" && entry.length > 0) {
      receiptIds.push(entry);
      return;
    }
    if (
      isRecord(entry) &&
      typeof entry.receiptId === "string" &&
      entry.receiptId.length > 0
    ) {
      receiptIds.push(entry.receiptId);
      return;
    }
    if (
      isRecord(entry) &&
      typeof entry.receiptHash === "string" &&
      entry.receiptHash.length > 0
    ) {
      receiptIds.push(entry.receiptHash);
      return;
    }
    throw new Error(verificationFailure(`${label} must contain receipt ids`));
  };
  const addValue = (value: unknown, label: string): void => {
    if (value === undefined) return;
    if (Array.isArray(value)) {
      for (const entry of value) {
        if (
          typeof entry === "string" ||
          (isRecord(entry) &&
            (typeof entry.receiptId === "string" ||
              typeof entry.receiptHash === "string") &&
            (entry.kind === undefined ||
              entry.kind === "workflow-verification-receipt-reference"))
        ) {
          addReceiptEntry(entry, label);
        } else proposals.push(entry);
      }
      return;
    }
    if (isRecord(value)) {
      const keys = Object.keys(value);
      if (
        value.kind === undefined &&
        (typeof value.receiptId === "string" ||
          typeof value.receiptHash === "string")
      ) {
        addReceiptEntry(value, label);
        return;
      }
      if (keys.some((key) => VERIFICATION_SUBMISSION_KEYS.has(key))) {
        const unknown = keys.find(
          (key) => !VERIFICATION_SUBMISSION_KEYS.has(key),
        );
        if (unknown) {
          throw new Error(
            verificationFailure(`${label} has unknown field: ${unknown}`),
          );
        }
        if (value.proposals !== undefined) {
          if (!Array.isArray(value.proposals)) {
            throw new Error(
              verificationFailure(`${label}.proposals must be an array`),
            );
          }
          proposals.push(...value.proposals);
        }
        for (const key of ["receiptIds", "receipts"] as const) {
          const wrapperIds = value[key];
          if (wrapperIds === undefined) continue;
          if (!Array.isArray(wrapperIds)) {
            throw new Error(
              verificationFailure(`${label}.${key} must be an array`),
            );
          }
          for (const entry of wrapperIds) {
            if (
              typeof entry === "string" ||
              (isRecord(entry) &&
                (typeof entry.receiptId === "string" ||
                  typeof entry.receiptHash === "string") &&
                (entry.kind === undefined ||
                  entry.kind === "workflow-verification-receipt-reference"))
            ) {
              addReceiptEntry(entry, `${label}.${key}`);
            } else {
              proposals.push(entry);
            }
          }
        }
        return;
      }
      proposals.push(value);
      return;
    }
    throw new Error(
      verificationFailure(`${label} must be a proposal, wrapper, or array`),
    );
  };
  addValue(submission.verification, "Verification submission");
  addValue(submission.verificationReceipts, "verificationReceipts");
  if (submission.verificationReceiptIds !== undefined) {
    if (!Array.isArray(submission.verificationReceiptIds)) {
      throw new Error(
        verificationFailure("verificationReceiptIds must be an array"),
      );
    }
    for (const entry of submission.verificationReceiptIds) {
      if (typeof entry !== "string" || entry.length === 0) {
        throw new Error(
          verificationFailure(
            "verificationReceiptIds must contain non-empty strings",
          ),
        );
      }
      receiptIds.push(entry);
    }
  }
  if (submission.receiptIds !== undefined) {
    if (!Array.isArray(submission.receiptIds)) {
      throw new Error(verificationFailure("receiptIds must be an array"));
    }
    for (const entry of submission.receiptIds) {
      if (typeof entry !== "string" || entry.length === 0) {
        throw new Error(
          verificationFailure("receiptIds must contain non-empty strings"),
        );
      }
      receiptIds.push(entry);
    }
  }
  if (receiptIds.length > 64 || proposals.length > 64) {
    throw new Error(verificationFailure("submission exceeds its bound"));
  }
  if (new Set(receiptIds).size !== receiptIds.length) {
    throw new Error(
      verificationFailure("submission contains duplicate receipt ids"),
    );
  }
  return { proposals, receiptIds };
}

/** Machine adapters share the runtime's accepted verification representations.
 * Manual evidence remains reserved for an authenticated person's adapter. */
export function validateWorkflowMachineVerification(
  submission: WorkflowMachineSubmission,
): void {
  const { proposals } = normalizedVerificationSubmission(submission);
  if (
    proposals.some(
      (proposal) => isRecord(proposal) && proposal.kind === "manual-evidence",
    )
  )
    throw new Error(
      "A signed-in person supplies human verification evidence in Badger",
    );
}

export async function verifyStoredVerificationReceipts(
  runRoot: string,
  state: RunState,
  identity: WorkflowExecutionIdentity,
  pkg: Awaited<ReturnType<typeof readSkillSnapshot>>,
): Promise<void> {
  const profile = identity.durabilityProfile;
  const references = state.workflowRuntime?.verificationReceipts ?? [];
  if (references.length === 0) return;
  if (!profile?.capabilities.includes("verification-receipts")) {
    throw new Error(
      "WorkflowRuntime verification receipt state requires verification-receipts capability",
    );
  }
  if (
    profile.bounds.verificationReceiptCount !== undefined &&
    references.length > profile.bounds.verificationReceiptCount
  ) {
    throw new Error(
      "WorkflowRuntime verification receipt count exceeds its bound",
    );
  }
  const ids = new Set<string>();
  for (const reference of references) {
    if (ids.has(reference.receiptId)) {
      throw new Error(
        `WorkflowRuntime verification receipt is duplicated: ${reference.receiptId}`,
      );
    }
    ids.add(reference.receiptId);
    const receipt = await readWorkflowVerificationReceipt(
      runRoot,
      reference.receiptHash,
      profile,
    );
    if (!receipt) {
      throw new Error(
        `WorkflowRuntime verification receipt is missing: ${reference.receiptId}`,
      );
    }
    if (
      !receiptReferencesEqual(
        workflowVerificationReceiptReference(receipt),
        reference,
      ) ||
      receipt.runId !== state.runId ||
      receipt.protocolHash !== identity.protocolHash ||
      receipt.packageHash !== identity.packageHash ||
      receipt.snapshotHash !== identity.snapshotHash ||
      !sameExecutionIdentity(receipt.execution, identity)
    ) {
      throw new Error(
        `WorkflowRuntime verification receipt identity is invalid: ${reference.receiptId}`,
      );
    }
    for (const candidate of receipt.candidateArtifacts) {
      const version = state.workflowRuntime?.artifactVersions.find(
        (entry) => entry.id === candidate.versionId,
      );
      if (
        !version ||
        version.artifactId !== candidate.artifactId ||
        version.contentHash !== candidate.contentHash ||
        !sameStableValue(version.producer, candidate.producer)
      ) {
        throw new Error(
          `WorkflowRuntime verification receipt candidate artifact identity is invalid: ${reference.receiptId}`,
        );
      }
    }
    for (const candidate of receipt.scope.evidence) {
      const declaration = workflowEvidenceDeclaration(
        pkg.runtime!.protocol,
        candidate.id,
      );
      const visit = state.workflowRuntime?.visits.find(
        (entry) => entry.attemptId === candidate.producer.attemptId,
      );
      const outcome = visit?.outcomes.find(
        (entry) => entry.actionId === candidate.producer.actionId,
      );
      const value = evidenceValue(outcome?.evidence, declaration);
      if (
        !visit ||
        !outcome ||
        outcome.status !== "succeeded" ||
        !value.found
      ) {
        throw new Error(
          `WorkflowRuntime verification receipt evidence identity is invalid: ${reference.receiptId}`,
        );
      }
      const expected = workflowEvidenceReference(
        state,
        declaration,
        visit,
        outcome.actionId,
        value.value,
        candidate.required,
      );
      if (!sameStableValue(expected, candidate)) {
        throw new Error(
          `WorkflowRuntime verification receipt evidence identity is invalid: ${reference.receiptId}`,
        );
      }
    }
    const outcomeLocation = state.workflowRuntime?.visits
      .map((visit) => ({
        visit,
        outcome: visit.outcomes.find((outcome) =>
          outcome.verificationReceiptIds?.includes(reference.receiptId),
        ),
      }))
      .find((candidate) => candidate.outcome !== undefined);
    if (!outcomeLocation) {
      throw new Error(
        `WorkflowRuntime verification receipt is detached from an outcome: ${reference.receiptId}`,
      );
    }
    const outcome = outcomeLocation.outcome;
    if (!outcome) {
      throw new Error(
        `WorkflowRuntime verification receipt is detached from an outcome: ${reference.receiptId}`,
      );
    }
    const nodeId = Object.entries(identity.nodeToStep).find(
      ([, stepId]) => stepId === outcomeLocation.visit.stepId,
    )?.[0];
    const node = pkg.runtime?.protocol.nodes.find(
      (candidate) => candidate.id === nodeId,
    );
    const requirement = verificationRequirements(node).find(
      (candidate) => candidate.id === receipt.requirementId,
    );
    if (
      !nodeId ||
      !node ||
      !requirement ||
      receipt.role !== requirement.role ||
      !requirement.kinds.includes(receipt.receiptKind) ||
      receipt.nodeId !== nodeId ||
      receipt.attemptId !== outcomeLocation.visit.attemptId ||
      receipt.cycleId !== outcomeLocation.visit.cycleId ||
      receipt.actionId !== outcome.actionId ||
      receipt.revision !==
        workflowOutcomeRevision(
          state,
          outcomeLocation.visit.attemptId,
          outcome.actionId,
        )
    ) {
      throw new Error(
        `WorkflowRuntime verification receipt context is invalid: ${reference.receiptId}`,
      );
    }
    assertWorkflowVerifierSignature(
      requirement.verifierPin,
      receipt,
      requirement.localChecker,
    );
  }
}

export function prepareVerificationReceiptRecords(
  mutation: WorkflowArtifactMutation | undefined,
  profile: WorkflowDurabilityProfile | undefined,
): PrepareOutcomeMutation | undefined {
  const records = mutation?.verificationReceiptRecords ?? [];
  if (records.length === 0) return undefined;
  if (!profile) {
    throw new Error(
      verificationFailure("persistence requires a durability profile"),
    );
  }
  return async (_runRoot, _state, _outcome, overlay) => {
    if (!overlay) {
      throw new Error(verificationFailure("persistence requires a transition"));
    }
    const seen = new Set<string>();
    for (const receipt of records) {
      if (seen.has(receipt.receiptHash)) continue;
      seen.add(receipt.receiptHash);
      const reference = await stageWorkflowVerificationReceipt({
        runRoot: _runRoot,
        receipt,
        transition: overlay,
        profile,
      });
      const referenceIndex = mutation?.verificationReceipts?.findIndex(
        (candidate) => candidate.receiptHash === receipt.receiptHash,
      );
      if (referenceIndex !== undefined && referenceIndex >= 0) {
        mutation!.verificationReceipts![referenceIndex] = reference;
      }
    }
  };
}

function receiptReferencesEqual(
  left: WorkflowVerificationReceiptReference,
  right: WorkflowVerificationReceiptReference,
): boolean {
  return sameStableValue(left, right);
}

async function validateCurrentVerificationReceipt(
  prepared: PreparedWorkflowSubmission,
  requirement: ResolvedWorkflowVerificationRequirement,
  receipt: WorkflowVerificationReceipt,
  reference: WorkflowVerificationReceiptReference,
  scope: WorkflowDecisionScopeSnapshot,
  contentSnapshotHash: string | null,
): Promise<void> {
  const identity = prepared.verified.identity;
  const state = prepared.verified.state;
  const runtime = state.workflowRuntime;
  const attempt = runtime?.currentAttempt;
  const expectedKinds = requirement.kinds;
  if (
    !receiptReferencesEqual(
      workflowVerificationReceiptReference(receipt),
      reference,
    )
  ) {
    throw new Error(
      verificationFailure(
        `reference does not match stored receipt: ${receipt.receiptId}`,
      ),
    );
  }
  if (
    receipt.runId !== state.runId ||
    receipt.revision !== runtime?.revision ||
    receipt.actionId !== prepared.pending.id ||
    receipt.nodeId !== prepared.node ||
    receipt.cycleId !== (attempt?.cycleId ?? null) ||
    receipt.attemptId !== attempt?.id ||
    receipt.protocolHash !== identity.protocolHash ||
    receipt.packageHash !== identity.packageHash ||
    receipt.snapshotHash !== identity.snapshotHash ||
    !sameExecutionIdentity(receipt.execution, identity) ||
    receipt.requirementId !== requirement.id ||
    receipt.role !== requirement.role ||
    !expectedKinds.includes(receipt.receiptKind) ||
    receipt.scopeHash !== workflowScopeHash(scope) ||
    !sameStableValue(receipt.scope, scope) ||
    receipt.contentSnapshotHash !== contentSnapshotHash ||
    !sameStableValue(
      receipt.candidateArtifacts,
      scope.artifacts.map((entry) => ({
        artifactId: entry.id,
        versionId: entry.versionId,
        contentHash: entry.contentHash,
        producer: entry.producer,
      })),
    )
  ) {
    throw new Error(verificationFailure(`is stale: ${receipt.receiptId}`));
  }
  assertWorkflowVerifierSignature(
    requirement.verifierPin,
    receipt,
    requirement.localChecker,
  );
  for (const artifact of scope.artifacts) {
    const version = runtime?.artifactVersions.find(
      (candidate) => candidate.id === artifact.versionId,
    );
    if (!version) {
      throw new Error(
        verificationFailure(
          `candidate artifact is missing: ${artifact.versionId}`,
        ),
      );
    }
    try {
      await validateWorkflowArtifactVersion(
        prepared.location.runRoot,
        prepared.verified.package.runtime!.protocol,
        version,
      );
    } catch (error) {
      throw new Error(
        verificationFailure(
          `candidate artifact is stale: ${artifact.versionId} (${error instanceof Error ? error.message : String(error)})`,
        ),
      );
    }
  }
}

function receiptIdsForRequirement(
  refs: readonly WorkflowVerificationReceiptReference[],
  requirement: ResolvedWorkflowVerificationRequirement,
  submittedIds: readonly string[],
): WorkflowVerificationReceiptReference[] {
  return refs.filter(
    (reference) =>
      reference.requirementId === requirement.id &&
      (submittedIds.includes(reference.receiptId) ||
        submittedIds.includes(reference.receiptHash)),
  );
}

export async function verificationMutationForSubmission(
  prepared: PreparedWorkflowSubmission,
  submission: WorkflowSubmission,
  artifactMutation: WorkflowArtifactMutation | undefined,
): Promise<{ mutation?: WorkflowArtifactMutation; blockers: string[] }> {
  if (isWorkflowRepairAction(prepared.pending)) return { blockers: [] };
  const input = normalizedVerificationSubmission(submission);
  if (returnCheckpointFor(prepared, submission)) {
    return {
      blockers:
        input.proposals.length || input.receiptIds.length
          ? ["An upstream checkpoint cannot also submit terminal verification"]
          : [],
    };
  }
  const submissionSucceeded =
    isDecisionSubmission(submission) || submission.status === "succeeded";
  if (input.proposals.length === 0 && input.receiptIds.length === 0) {
    const node = prepared.verified.package.runtime!.protocol.nodes.find(
      (candidate) => candidate.id === prepared.node,
    );
    const requirements = verificationRequirements(node);
    return {
      blockers: submissionSucceeded
        ? requirements.map((requirement) =>
            verificationFailure(`is required: ${requirement.id}`),
          )
        : [],
    };
  }
  const profile = prepared.verified.identity.durabilityProfile;
  if (!profile || !profile.capabilities.includes("verification-receipts")) {
    return {
      blockers: [
        verificationFailure(
          "submissions require the verification-receipts capability",
        ),
      ],
    };
  }
  const node = prepared.verified.package.runtime!.protocol.nodes.find(
    (candidate) => candidate.id === prepared.node,
  );
  const requirements = verificationRequirements(node);
  if (requirements.length === 0) {
    return {
      blockers: [
        verificationFailure("has no declared requirement for this Node"),
      ],
    };
  }
  const normalizedProposals: WorkflowVerificationReceiptProposal[] = [];
  const blockers: string[] = [];
  for (const proposal of input.proposals) {
    try {
      normalizedProposals.push(
        normalizeWorkflowVerificationProposal(proposal, profile),
      );
    } catch (error) {
      blockers.push(
        error instanceof Error
          ? error.message
          : verificationFailure(String(error)),
      );
    }
  }
  if (blockers.length > 0) return { blockers };
  const projectedState = workflowStateWithArtifactMutation(
    prepared.verified.state,
    artifactMutation,
  );
  const mutation: WorkflowArtifactMutation = {
    versions: [],
    selections: [],
    artifactPaths: {},
    selectedVersionIds: {},
    verificationReceipts: [],
    verificationReceiptRecords: [],
  };
  const usedProposalIndexes = new Set<number>();
  const usedReceiptIds = new Set<string>();
  for (const requirement of requirements) {
    const matchingProposals = normalizedProposals
      .map((proposal, index) => ({ proposal, index }))
      .filter(
        ({ proposal }) =>
          (proposal.requirementId === undefined ||
            proposal.requirementId === requirement.id) &&
          (proposal.role === undefined || proposal.role === requirement.role) &&
          requirement.kinds.includes(proposal.kind),
      );
    if (matchingProposals.length > 1) {
      blockers.push(
        verificationFailure(
          `has duplicate proposals for requirement: ${requirement.id}`,
        ),
      );
      continue;
    }
    const submittedRefs = receiptIdsForRequirement(
      prepared.verified.state.workflowRuntime?.verificationReceipts ?? [],
      requirement,
      input.receiptIds,
    );
    if (matchingProposals.length > 0 && submittedRefs.length > 0) {
      blockers.push(
        verificationFailure(
          `cannot submit a proposal and existing receipt together: ${requirement.id}`,
        ),
      );
      continue;
    }
    if (matchingProposals.length === 0 && submittedRefs.length > 1) {
      blockers.push(
        verificationFailure(
          `has multiple existing receipts for requirement: ${requirement.id}`,
        ),
      );
      continue;
    }
    if (matchingProposals.length === 0 && submittedRefs.length === 0) {
      if (submissionSucceeded) {
        blockers.push(verificationFailure(`is required: ${requirement.id}`));
      }
      continue;
    }
    let expectedScope: WorkflowDecisionScopeSnapshot;
    let expectedSnapshotHash: string | null;
    try {
      expectedScope = await captureWorkflowVerificationScope(
        prepared,
        requirement,
        projectedState,
      );
      expectedSnapshotHash = await currentWorkflowContentSnapshotBinding(
        prepared,
        projectedState,
      );
    } catch (error) {
      blockers.push(
        error instanceof Error
          ? error.message
          : verificationFailure(String(error)),
      );
      continue;
    }
    if (requirement.requireContentSnapshot && expectedSnapshotHash === null) {
      blockers.push(
        verificationFailure(`requires a content snapshot: ${requirement.id}`),
      );
      continue;
    }
    if (matchingProposals.length > 0) {
      const { proposal, index } = matchingProposals[0];
      usedProposalIndexes.add(index);
      if (requirement.localChecker) {
        if (isDecisionSubmission(submission)) {
          blockers.push(
            verificationFailure(
              "a packaged local check requires a machine Completion",
            ),
          );
          continue;
        }
        const issued = localCheckerResults.get(
          input.proposals[index] as object,
        );
        const bound = localCheckBinding(
          prepared.verified.state.runId,
          prepared.pending.id,
          prepared.pending.attemptId,
          prepared.verified.state.workflowRuntime?.revision,
          prepared.verified.identity.snapshotHash,
          {
            verification: input.proposals[index],
            evidence: submission.evidence,
            artifacts: submission.artifacts,
            routing: submission.routing,
          },
        );
        if (
          issued !== bound ||
          (submission.attemptId !== undefined &&
            submission.attemptId !== prepared.pending.attemptId)
        ) {
          blockers.push(
            verificationFailure(
              "run the bound local checker for the current action and submit its exact result",
            ),
          );
          continue;
        }
      }
      if (
        proposal.requirementId !== undefined &&
        proposal.requirementId !== requirement.id
      ) {
        blockers.push(
          verificationFailure(
            `proposal requirement does not match: ${requirement.id}`,
          ),
        );
        continue;
      }
      if (proposal.role !== undefined && proposal.role !== requirement.role) {
        blockers.push(
          verificationFailure(
            `proposal role does not match: ${requirement.id}`,
          ),
        );
        continue;
      }
      try {
        workflowScopeSelectionMatches(expectedScope, proposal.scope);
        if (proposal.artifactVersions !== undefined) {
          for (const [requestedId, versionId] of Object.entries(
            proposal.artifactVersions,
          )) {
            const declaration = workflowArtifactDeclaration(
              prepared.verified.package.runtime!.protocol,
              requestedId,
            );
            const expected = expectedScope.artifacts.find(
              (reference) => reference.id === declaration.id,
            );
            if (!expected || expected.versionId !== versionId) {
              throw new Error(
                verificationFailure(
                  `candidate artifact version is stale: ${requestedId}`,
                ),
              );
            }
          }
        }
        if (
          proposal.contentSnapshotHash !== undefined &&
          proposal.contentSnapshotHash !== expectedSnapshotHash
        ) {
          throw new Error(
            verificationFailure(`content snapshot is stale: ${requirement.id}`),
          );
        }
        const receipt = createWorkflowVerificationReceipt(
          {
            proposal,
            requirementId: requirement.id,
            role: requirement.role,
            runId: prepared.verified.state.runId,
            revision: prepared.verified.state.workflowRuntime?.revision ?? 0,
            actionId: prepared.pending.id,
            nodeId: prepared.node!,
            cycleId:
              prepared.verified.state.workflowRuntime?.currentAttempt
                ?.cycleId ?? null,
            attemptId:
              prepared.verified.state.workflowRuntime?.currentAttempt?.id ?? "",
            execution: structuredClone(prepared.verified.identity),
            protocolHash: prepared.verified.identity.protocolHash,
            packageHash: prepared.verified.identity.packageHash,
            snapshotHash: prepared.verified.identity.snapshotHash,
            scope: expectedScope,
            contentSnapshotHash: expectedSnapshotHash,
          },
          profile,
        );
        assertWorkflowVerifierSignature(
          requirement.verifierPin,
          receipt,
          requirement.localChecker,
        );
        const reference = workflowVerificationReceiptReference(receipt);
        mutation.verificationReceipts!.push(reference);
        mutation.verificationReceiptRecords!.push(receipt);
        if (submissionSucceeded && receipt.status !== "passed") {
          blockers.push(
            verificationFailure(
              `does not pass requirement ${requirement.id}: ${receipt.status}`,
            ),
          );
        }
      } catch (error) {
        blockers.push(
          error instanceof Error
            ? error.message
            : verificationFailure(String(error)),
        );
      }
      continue;
    }
    const reference = submittedRefs[0];
    for (const submittedId of input.receiptIds) {
      if (
        submittedId === reference.receiptId ||
        submittedId === reference.receiptHash
      ) {
        usedReceiptIds.add(submittedId);
      }
    }
    if (!profile.capabilities.includes("verification-receipts")) {
      blockers.push(
        verificationFailure(
          "reuse requires the verification-receipts capability",
        ),
      );
      continue;
    }
    let receipt: WorkflowVerificationReceipt | null;
    try {
      receipt = await readWorkflowVerificationReceipt(
        prepared.location.runRoot,
        reference.receiptHash,
        profile,
      );
      if (!receipt)
        throw new Error(
          verificationFailure(`is missing: ${reference.receiptId}`),
        );
      await validateCurrentVerificationReceipt(
        prepared,
        requirement,
        receipt,
        reference,
        expectedScope,
        expectedSnapshotHash,
      );
      mutation.verificationReceipts!.push(reference);
      if (submissionSucceeded && receipt.status !== "passed") {
        blockers.push(
          verificationFailure(
            `does not pass requirement ${requirement.id}: ${receipt.status}`,
          ),
        );
      }
    } catch (error) {
      blockers.push(
        error instanceof Error
          ? error.message
          : verificationFailure(String(error)),
      );
    }
  }
  for (const [index, proposal] of normalizedProposals.entries()) {
    if (!usedProposalIndexes.has(index)) {
      blockers.push(
        verificationFailure(
          `proposal does not match a declared requirement: ${proposal.requirementId ?? proposal.role ?? proposal.kind}`,
        ),
      );
    }
  }
  for (const receiptId of input.receiptIds) {
    if (!usedReceiptIds.has(receiptId)) {
      blockers.push(
        verificationFailure(
          `receipt reference does not match a declared requirement: ${receiptId}`,
        ),
      );
    }
  }
  const existingCount =
    prepared.verified.state.workflowRuntime?.verificationReceipts.length ?? 0;
  const newIds = new Set(
    mutation.verificationReceipts!.map((reference) => reference.receiptId),
  );
  const newCount = [...newIds].filter(
    (id) =>
      !(
        prepared.verified.state.workflowRuntime?.verificationReceipts ?? []
      ).some((reference) => reference.receiptId === id),
  ).length;
  if (
    profile.bounds.verificationReceiptCount !== undefined &&
    existingCount + newCount > profile.bounds.verificationReceiptCount
  ) {
    blockers.push(verificationFailure("count exceeds its configured bound"));
  }
  return {
    mutation: blockers.length === 0 ? mutation : mutation,
    blockers,
  };
}

const localCheckerResults = new WeakMap<object, string>();

function localCheckBinding(
  runId: string,
  actionId: string,
  attemptId: string | null | undefined,
  revision: number | undefined,
  snapshotHash: string,
  result: {
    verification: unknown;
    evidence?: unknown;
    artifacts?: unknown;
    routing?: unknown;
  },
) {
  return sha256(
    JSON.stringify(
      stableValue({
        runId,
        actionId,
        attemptId,
        revision,
        snapshotHash,
        ...result,
      }),
    ),
  );
}

export async function verifyLocalCheckerResult(
  target: WorkflowRunTarget,
  packageRoot: string,
  requirementId: string,
  input: Record<string, unknown>,
) {
  const location = resolveWorkflowRunLocation(target);
  const verified = await verifyStoredRun(location);
  assertRuntimeCompatibility(verified.identity, verified.state.runId);
  const current = await continuationFromVerifiedRun(verified, location.runRoot);
  if (current.currentNode)
    await assertReturnBudget(
      location.runRoot,
      verified.package.runtime!.protocol,
      verified.state,
      current.currentNode,
    );
  const node = verified.package.runtime!.protocol.nodes.find(
    (item) => item.id === current.currentNode,
  );
  const requirement = node?.guardrails.find(
    (guard) =>
      guard.verification &&
      (guard.verification.id ?? guard.id) === requirementId,
  )?.verification;
  const checker = requirement?.localChecker;
  if (
    !checker ||
    current.disposition !== "continue" ||
    current.pendingAction?.type !== "invoke_skill"
  )
    throw new Error("No current action for this packaged local checker");
  const roots = Object.fromEntries(
    current.receiptOutputs
      .filter((output) => output.root.name)
      .map((output) => [output.root.name, output.root.path]),
  );
  const result = await withCheckedLocalModule<Record<string, unknown>>(
    packageRoot,
    checker,
    async (helpers) =>
      helpers[checker.verify]({
        ...input,
        ...checker.parameters,
        ...roots,
        run: current,
      }),
  );
  const proposal = result.verification;
  if (
    !isRecord(proposal) ||
    proposal.kind !== "automated-check" ||
    proposal.role !== requirement.role
  )
    throw new Error(
      "Local checker returned a different verification requirement",
    );
  if (checker.outcomes && proposal.status === "passed") {
    checkLocalEvidence(
      node!,
      verified.package.runtime!.protocol,
      checker.outcomes,
      result,
    );
  }
  const verification = {
    ...proposal,
    requirementId,
    provider: "package-local",
    verifierSubject: "sha256:" + checker.sha256,
  };
  const boundResult = {
    verification,
    evidence: result.evidence,
    artifacts: result.artifacts,
    routing: result.routing,
  };
  localCheckerResults.set(
    verification,
    localCheckBinding(
      current.runId,
      current.pendingAction.id,
      current.attemptId,
      current.revision,
      current.execution.snapshotHash,
      boundResult,
    ),
  );
  return { ...result, verification };
}
