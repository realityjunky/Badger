import type { WorkflowRunReport } from "./types.js";
import {
  WORKFLOW_RUNTIME_BUILD_ID,
  WORKFLOW_RUNTIME_CONTRACT_VERSION,
} from "./versions.js";

export const WORKFLOW_RUNTIME_CAPABILITIES = Object.freeze([
  "reports",
  "findings",
  "trajectory",
  "recovery",
  "execution-compatibility",
] as const);
export type WorkflowRuntimeCapability =
  (typeof WORKFLOW_RUNTIME_CAPABILITIES)[number];
export const workflowRuntimeContractOffer = Object.freeze({
  contractVersion: WORKFLOW_RUNTIME_CONTRACT_VERSION,
  runtimeBuildId: WORKFLOW_RUNTIME_BUILD_ID,
  capabilities: WORKFLOW_RUNTIME_CAPABILITIES,
});

export function negotiateWorkflowRuntimeContract(
  offer: { contractVersion: number; capabilities: readonly string[] },
  required: readonly WorkflowRuntimeCapability[] = [
    "reports",
    "findings",
    "trajectory",
  ],
) {
  const compatible =
    offer?.contractVersion === WORKFLOW_RUNTIME_CONTRACT_VERSION &&
    Array.isArray(offer.capabilities) &&
    offer.capabilities.length <= 64 &&
    new Set(offer.capabilities).size === offer.capabilities.length &&
    offer.capabilities.every((entry) => typeof entry === "string") &&
    required.every((capability) => offer.capabilities.includes(capability));
  return {
    compatible,
    contractVersion: compatible ? WORKFLOW_RUNTIME_CONTRACT_VERSION : null,
    capabilities: compatible
      ? WORKFLOW_RUNTIME_CAPABILITIES.filter((capability) =>
          offer.capabilities.includes(capability),
        )
      : [],
  };
}

export function workflowRuntimeReportEnvelope(report: WorkflowRunReport) {
  return {
    kind: "badger-runtime-report" as const,
    contractVersion: WORKFLOW_RUNTIME_CONTRACT_VERSION,
    capabilities: [...WORKFLOW_RUNTIME_CAPABILITIES],
    report,
  };
}
export type WorkflowRuntimeReportContract = ReturnType<
  typeof workflowRuntimeReportEnvelope
>;
