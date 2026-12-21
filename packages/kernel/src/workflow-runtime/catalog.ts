export const WORKFLOW_FINDING_CATALOG_VERSION = 1 as const;
export const MAX_WORKFLOW_FINDINGS = 32;
export const MAX_WORKFLOW_FINDING_MESSAGE_LENGTH = 512;
export const MAX_WORKFLOW_FINDING_PATH_LENGTH = 256;
export const MAX_WORKFLOW_FINDING_OPERATION_ARGS = 16;
export const MAX_WORKFLOW_FINDING_OPERATION_ARG_LENGTH = 256;
export const MAX_WORKFLOW_FINDINGS_ENCODED_BYTES = 16 * 1024;

export type WorkflowFindingCatalogVersion =
  typeof WORKFLOW_FINDING_CATALOG_VERSION;

export const WORKFLOW_FINDING_SEVERITIES = [
  "info",
  "warning",
  "error",
] as const;
export type WorkflowFindingSeverity =
  (typeof WORKFLOW_FINDING_SEVERITIES)[number];

export const WORKFLOW_FINDING_REQUIRED_ACTIONS = [
  "none",
  "execute",
  "decide",
  "repair",
  "retry",
  "stop",
] as const;
export type WorkflowFindingRequiredAction =
  (typeof WORKFLOW_FINDING_REQUIRED_ACTIONS)[number];

export const WORKFLOW_FINDING_OPERATION_IDS = [
  "workflow.start",
  "workflow.resume",
  "workflow.submit",
  "workflow.recover",
] as const;
export type WorkflowFindingOperationId =
  (typeof WORKFLOW_FINDING_OPERATION_IDS)[number];

export interface WorkflowFindingOperation {
  id: WorkflowFindingOperationId;
  args: string[];
}

export const WORKFLOW_FINDING_CODES = [
  "action-available",
  "action-already-pending",
  "adaptive-requires-agent",
  "agent-not-allowed",
  "artifact-capability-required",
  "artifact-content-drift",
  "artifact-failed-submission",
  "artifact-invalid",
  "artifact-oversized",
  "artifact-stale-attempt",
  "external-root-binding-required",
  "artifact-unknown-version",
  "completion-invalid-artifact",
  "completion-missing-artifact",
  "completion-missing-augmentation",
  "completion-missing-evidence",
  "completion-missing-guardrail",
  "completion-missing-required-skill",
  "confirmation-required",
  "checkpoint-history-ambiguous",
  "checkpoint-invalid",
  "catalog-version-unsupported",
  "cycle-budget-exhausted",
  "cycle-invalid",
  "decision-required",
  "evaluation-warning",
  "identity-invalid",
  "runtime-incompatible",
  "iteration-budget-exhausted",
  "no-pending-action",
  "pending-action-invalid",
  "revision-conflict",
  "recovery-required",
  "retry-budget-exhausted",
  "route-ambiguous",
  "route-invalid-value",
  "route-no-match",
  "route-unknown-field",
  "run-not-found",
  "run-lock-active",
  "run-lock-release-conflict",
  "run-lock-stale",
  "run-lock-unknown",
  "run-status",
  "scope-invalid",
  "scope-unavailable",
  "skill-not-allowed",
  "snapshot-incomplete",
  "snapshot-storage-failed",
  "snapshot-unsafe-scope",
  "snapshot-unstable",
  "state-invalid",
  "tool-not-allowed",
  "unknown-current-step",
  "unknown-next-step",
  "verification-receipt-required",
  "verification-receipt-invalid",
  "verification-receipt-stale",
  "verification-receipt-failed",
  "verification-receipt-storage-failed",
  "repair-stagnation-warning",
  "repair-stagnation-stop",
  "repair-iteration-limit",
  "repair-override-exhausted",
  "repair-decision-invalid",
  "finalization-plan-stale",
  "finalization-transaction-unknown",
  "finalization-rollback",
  "finalization-receipt-invalid",
] as const;
export type WorkflowFindingCode = (typeof WORKFLOW_FINDING_CODES)[number];
