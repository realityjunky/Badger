import type {
  FinalizationRefresh,
  ManualRunResult,
  PrepareFinalizationOutcome,
} from "../engine/manual-run.js";
import type { EngineAction } from "../engine/types.js";
import type {
  WorkflowDurabilityProfile,
  WorkflowFinalizationConfirmationRecord,
  WorkflowFinalizationDefinition,
  WorkflowFinalizationPendingConfirmation,
  WorkflowFinalizationPreview,
  WorkflowFinalizationState,
} from "../types.js";
import { sha256, stableValue } from "../util.js";
import {
  applyWorkflowFinalization,
  buildWorkflowFinalizationPreview,
  clearWorkflowFinalizationTransaction,
  hashWorkflowFinalizationRationale,
  readWorkflowFinalizationTransaction,
  workflowFinalizationReceiptReference,
  WorkflowFinalizationTransactionPendingError,
} from "./finalization.js";
import { findingFromBlocker, recoveryRequiredFinding } from "./findings.js";
import {
  type ResolvedWorkflowRunLocation,
  resolveWorkflowRunLocation,
} from "./location.js";
import { readWorkflowTransitionJournal } from "./transition-journal.js";
import type {
  WorkflowContinuation,
  WorkflowExecutionIdentity,
  WorkflowRunTarget,
} from "./types.js";

import { withAdditionalFindings } from "./checkpoint-flow.js";
import {
  durabilityProfileForLocation,
  usesWorkflowFinalization,
  withStructuredRuntimeErrors,
} from "./run-lock-flow.js";
import {
  continuationFromVerifiedRun,
  verifyStoredRun,
} from "./run-verification.js";
import type { VerifiedWorkflowRun } from "./run-verification.js";
import { validateFinalizationEvidenceBindings } from "./submission.js";

export function isWorkflowFinalizationAction(
  action: EngineAction | null,
): action is EngineAction & {
  finalization: WorkflowFinalizationPendingConfirmation;
} {
  return Boolean(action?.type === "ask_user" && action.finalization);
}

export async function previewWorkflowFinalization(
  target: WorkflowRunTarget,
): Promise<WorkflowFinalizationPreview> {
  return withStructuredRuntimeErrors(async () => {
    const location = resolveWorkflowRunLocation(target);
    const journal = await readWorkflowTransitionJournal(location.runRoot);
    if (journal) {
      throw new Error(
        "Workflow finalization preview is unavailable during recovery",
      );
    }
    const locationProfile = await durabilityProfileForLocation(location);
    if (locationProfile?.capabilities.includes("transactional-finalization")) {
      const transaction = await readWorkflowFinalizationTransaction(
        location.runRoot,
        locationProfile,
      );
      if (transaction) {
        throw new WorkflowFinalizationTransactionPendingError(transaction);
      }
    }
    const verified = await verifyStoredRun(location);
    const definition = verified.package.runtime?.protocol.finalization;
    const profile = verified.identity.durabilityProfile;
    if (
      !definition ||
      !profile?.capabilities.includes("transactional-finalization")
    ) {
      throw new Error("Workflow finalization is not enabled for this Run");
    }
    await validateFinalizationEvidenceBindings(
      location,
      verified.state,
      definition,
      profile,
    );
    return buildWorkflowFinalizationPreview({
      baseRoot: location.contentSnapshotRoot,
      state: verified.state,
      execution: verified.identity,
      definition,
      profile,
    });
  });
}

export async function finalizationRecoveryRequiredContinuation(
  location: ResolvedWorkflowRunLocation,
  transaction: import("./finalization.js").WorkflowFinalizationTransaction,
  unknownPaths: readonly string[] = [],
): Promise<WorkflowContinuation> {
  const verified = await verifyStoredRun(location);
  const current = await continuationFromVerifiedRun(verified, location.runRoot);
  current.finalizationPending = {
    transactionId: transaction.transactionId,
    status: transaction.status,
    planHash: transaction.plan.planHash,
  };
  return withAdditionalFindings(
    current,
    [
      recoveryRequiredFinding(
        verified.state.workflowRuntime?.revision ?? transaction.revision,
        verified.state.pending,
        ".badger/finalization/transaction.json",
      ),
      ...unknownPaths.map((unknownPath) =>
        findingFromBlocker(
          `Workflow finalization observed an unknown file identity: ${unknownPath}`,
          { path: unknownPath },
        ),
      ),
    ],
    "blocked",
  );
}

function workflowFinalizationConfirmationAction(
  preview: WorkflowFinalizationPreview,
  sourceActionId: string,
  currentRevision = preview.revision,
): EngineAction {
  const decisionId = `workflow-finalization-${preview.planHash.slice(0, 24)}`;
  const actionId = `workflow-finalization-confirm-${sha256(
    JSON.stringify(
      stableValue({
        runId: preview.runId,
        planHash: preview.planHash,
        revision: preview.revision,
        currentRevision,
      }),
    ),
  ).slice(0, 24)}`;
  const pending: WorkflowFinalizationPendingConfirmation = {
    schemaVersion: 1,
    kind: "workflow-finalization-confirmation",
    decisionId,
    actionId,
    sourceActionId,
    planHash: preview.planHash,
    revision: currentRevision,
    planRevision: preview.revision,
    contentSnapshotHash: preview.contentSnapshotHash,
    verificationReceiptIds: [...preview.verificationReceiptIds],
    reviewer: structuredClone(preview.confirmation.reviewer!),
    rationale: structuredClone(preview.confirmation.rationale!),
  };
  return {
    id: actionId,
    stepId: null,
    type: "ask_user",
    decisionId,
    question: "Review and confirm the declared local finalization plan.",
    choices: [
      { id: "confirm", label: "Apply finalization" },
      { id: "cancel", label: "Cancel finalization" },
    ],
    requiredInputs: { type: "object", fields: [] },
    rationale: structuredClone(preview.confirmation.rationale!),
    reviewer: structuredClone(preview.confirmation.reviewer!),
    finalization: pending,
  };
}

export function prepareWorkflowFinalizationForLocation(
  location: ResolvedWorkflowRunLocation,
  definition: WorkflowFinalizationDefinition,
  profile: WorkflowDurabilityProfile,
  execution: WorkflowExecutionIdentity,
): PrepareFinalizationOutcome {
  return async (_runRoot, before, outcome, advanced, pending) => {
    const runtime = advanced.workflowRuntime;
    if (!runtime)
      throw new Error("Workflow finalization requires WorkflowRuntime state");

    if (outcome.finalization && isWorkflowFinalizationAction(pending)) {
      await validateFinalizationEvidenceBindings(
        location,
        before,
        definition,
        profile,
      );
      const pendingConfirmation =
        before.workflowRuntime?.finalization?.pendingConfirmation;
      if (!pendingConfirmation || !isWorkflowFinalizationAction(pending)) {
        throw new Error("Workflow finalization confirmation state is missing");
      }
      const plan = await buildWorkflowFinalizationPreview({
        baseRoot: location.contentSnapshotRoot,
        state: before,
        execution,
        definition,
        profile,
      });
      if (plan.planHash !== pendingConfirmation.planHash) {
        throw new Error("Workflow finalization preview is stale");
      }
      const choiceId = outcome.finalization.choiceId;
      if (choiceId === "cancel") {
        return {
          state: {
            ...advanced,
            status: "blocked",
            currentStep: null,
            workflowRuntime: {
              ...runtime,
              finalization: {
                schemaVersion: 1,
                status: "rolled-back",
                planHash: pendingConfirmation.planHash,
                revision: runtime.revision,
                sourceActionId: pendingConfirmation.sourceActionId,
                planRevision: pendingConfirmation.planRevision,
                confirmationActionId: pending.id,
                confirmationCount:
                  (before.workflowRuntime?.finalization?.confirmationCount ??
                    0) + 1,
              },
            },
          },
          action: null,
          reason: "Workflow finalization was cancelled",
        };
      }
      if (choiceId !== "confirm") {
        throw new Error("Workflow finalization choice is invalid");
      }
      if (!outcome.reviewer) {
        throw new Error(
          "Workflow finalization confirmation reviewer is missing",
        );
      }
      const confirmation: WorkflowFinalizationConfirmationRecord = {
        decisionId: pendingConfirmation.decisionId,
        actionId: pending.id,
        sourceActionId: pendingConfirmation.sourceActionId,
        planHash: pendingConfirmation.planHash,
        revision: before.workflowRuntime?.revision ?? 0,
        choiceId: "confirm",
        reviewer: {
          subject: outcome.reviewer.subject,
          authorities: [...outcome.reviewer.authorities].sort((left, right) =>
            left.localeCompare(right),
          ),
        },
        rationaleHash: hashWorkflowFinalizationRationale(outcome.rationale),
        confirmedAt: new Date().toISOString(),
      };
      const applied = await applyWorkflowFinalization({
        runRoot: location.runRoot,
        baseRoot: location.contentSnapshotRoot,
        profile,
        plan,
        definition,
        execution,
        sourceActionId: pendingConfirmation.sourceActionId,
        resultingRevision: runtime.revision,
        confirmation,
      });
      const receipt = workflowFinalizationReceiptReference(applied.receipt);
      const rolledBack = applied.status === "rolled-back";
      return {
        state: {
          ...advanced,
          status: rolledBack ? "blocked" : "completed",
          currentStep: null,
          workflowRuntime: {
            ...runtime,
            finalization: {
              schemaVersion: 1,
              status: rolledBack ? "rolled-back" : "committed",
              planHash: pendingConfirmation.planHash,
              revision: runtime.revision,
              sourceActionId: pendingConfirmation.sourceActionId,
              planRevision: pendingConfirmation.planRevision,
              confirmationActionId: pending.id,
              confirmationCount:
                (before.workflowRuntime?.finalization?.confirmationCount ?? 0) +
                1,
              transactionId: applied.transaction.transactionId,
              receipt,
            },
          },
        },
        action: null,
        ...(rolledBack
          ? { reason: "Workflow finalization was rolled back" }
          : {}),
      };
    }

    if (advanced.status !== "completed" || definition.operations.length === 0) {
      return undefined;
    }
    await validateFinalizationEvidenceBindings(
      location,
      before,
      definition,
      profile,
    );
    const plan = await buildWorkflowFinalizationPreview({
      baseRoot: location.contentSnapshotRoot,
      state: before,
      execution,
      definition,
      profile,
    });
    if (
      outcome.finalization?.planHash !== undefined &&
      outcome.finalization.planHash !== plan.planHash
    ) {
      throw new Error("Workflow finalization preview is stale");
    }
    if (!plan.requiresConfirmation) {
      throw new Error("Workflow finalization confirmation is required");
    }
    const action = workflowFinalizationConfirmationAction(
      plan,
      pending.id,
      runtime.revision,
    );
    const finalization: WorkflowFinalizationState = {
      schemaVersion: 1,
      status: "awaiting-confirmation",
      planHash: plan.planHash,
      revision: runtime.revision,
      sourceActionId: pending.id,
      planRevision: plan.revision,
      pendingConfirmation: action.finalization,
    };
    return {
      state: {
        ...advanced,
        status: "waiting",
        pending: action.id,
        currentStep: null,
        workflowRuntime: { ...runtime, finalization },
      },
      action,
    };
  };
}

export async function clearFinalizationAfterResult(
  location: ResolvedWorkflowRunLocation,
  result: ManualRunResult,
): Promise<void> {
  const profile = result.state.runtimeIdentity?.durabilityProfile;
  const finalization = result.state.workflowRuntime?.finalization;
  if (
    !usesWorkflowFinalization(profile) ||
    !finalization?.transactionId ||
    (finalization.status !== "committed" &&
      finalization.status !== "rolled-back")
  ) {
    return;
  }
  await clearWorkflowFinalizationTransaction(
    location.runRoot,
    profile!,
    location.contentSnapshotRoot,
  );
}

export async function refreshWorkflowFinalization(
  location: ResolvedWorkflowRunLocation,
  verified: VerifiedWorkflowRun,
): Promise<FinalizationRefresh | undefined> {
  const pending = verified.pending;
  if (!isWorkflowFinalizationAction(pending)) return undefined;
  const definition = verified.package.runtime?.protocol.finalization;
  const profile = verified.identity.durabilityProfile;
  if (!definition || !profile) {
    throw new Error("Workflow finalization declaration is missing");
  }
  await validateFinalizationEvidenceBindings(
    location,
    verified.state,
    definition,
    profile,
  );
  const preview = await buildWorkflowFinalizationPreview({
    baseRoot: location.contentSnapshotRoot,
    state: verified.state,
    execution: verified.identity,
    definition,
    profile,
  });
  if (preview.planHash === pending.finalization.planHash) return undefined;
  const runtime = verified.state.workflowRuntime;
  if (!runtime) {
    throw new Error("Workflow finalization requires WorkflowRuntime state");
  }
  const action = workflowFinalizationConfirmationAction(
    preview,
    pending.finalization.sourceActionId,
    runtime.revision,
  );
  if (!action.finalization) {
    throw new Error("Workflow finalization refresh action is incomplete");
  }
  return {
    action,
    state: {
      ...verified.state,
      pending: action.id,
      status: "waiting",
      currentStep: null,
      workflowRuntime: {
        ...runtime,
        finalization: {
          schemaVersion: 1,
          status: "awaiting-confirmation",
          planHash: preview.planHash,
          revision: runtime.revision,
          sourceActionId: pending.finalization.sourceActionId,
          planRevision: preview.revision,
          ...(runtime.finalization?.confirmationCount
            ? {
                confirmationCount: runtime.finalization.confirmationCount,
                confirmationActionId: runtime.finalization.confirmationActionId,
              }
            : {}),
          pendingConfirmation: action.finalization,
        },
      },
    },
  };
}
