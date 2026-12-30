import type { RunState } from "../engine/types.js";
import type { WorkflowDurabilityProfile } from "../types.js";
import { stableValue } from "../util.js";
import { WORKFLOW_FINDING_CATALOG_VERSION } from "./findings.js";
import type {
  WorkflowDecisionSubmission,
  WorkflowExecutionIdentity,
  WorkflowSubmission,
} from "./types.js";

export function identityFromState(state: RunState): WorkflowExecutionIdentity {
  if (!state.runtimeIdentity) {
    throw new Error("Run is not a WorkflowRuntime Run");
  }
  return structuredClone(state.runtimeIdentity);
}

export function currentNode(
  state: RunState,
  identity: WorkflowExecutionIdentity,
  action: { stepId: string | null } | null,
): string | null {
  const step = action?.stepId ?? state.currentStep;
  if (!step) return null;
  return (
    Object.entries(identity.nodeToStep).find(
      ([, stepId]) => stepId === step,
    )?.[0] ?? null
  );
}

export function sameStableValue(left: unknown, right: unknown): boolean {
  return (
    JSON.stringify(stableValue(left)) === JSON.stringify(stableValue(right))
  );
}

export function sameExecutionIdentity(
  left: WorkflowExecutionIdentity,
  right: WorkflowExecutionIdentity,
): boolean {
  return sameStableValue(left, right);
}

export function sameDurableExecutionIdentity(
  left: WorkflowExecutionIdentity,
  right: WorkflowExecutionIdentity,
): boolean {
  return (
    sameExecutionIdentity(left, right) &&
    left.capabilityVersion === 3 &&
    right.capabilityVersion === 3 &&
    left.resolverHash !== undefined &&
    right.resolverHash !== undefined &&
    left.resolverHash === right.resolverHash &&
    left.findingCatalogVersion === WORKFLOW_FINDING_CATALOG_VERSION &&
    right.findingCatalogVersion === WORKFLOW_FINDING_CATALOG_VERSION &&
    left.durabilityProfile !== undefined &&
    right.durabilityProfile !== undefined
  );
}

export function durabilityReadOptions(
  state: RunState,
  key: keyof WorkflowDurabilityProfile["bounds"],
): { maxBytes?: number } {
  const maxBytes = state.runtimeIdentity?.durabilityProfile?.bounds[key];
  return maxBytes === undefined ? {} : { maxBytes };
}

export function isDecisionSubmission(
  submission: WorkflowSubmission,
): submission is WorkflowDecisionSubmission {
  return submission.kind === "decision";
}

export function verificationFailure(message: string): string {
  return `Workflow Verification Receipt ${message}`;
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return Boolean(value) && typeof value === "object" && !Array.isArray(value);
}
