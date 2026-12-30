// Facade for the workflow runtime. Every runtime declaration lives in one of
// the modules below, grouped by what it owns; import from this file to reach
// the runtime's public surface.
//
// - shared.ts: small cross-cutting helpers (identity, record and durability checks)
// - run-lock-flow.ts: Run lock wrapping, structured runtime errors, and which
//   durability profile a location uses (the low-level lock file lives in run-lock.ts)
// - verification.ts: verification submissions, receipt validation, and local checker results
// - scope.ts: content snapshot, artifact, evidence, and outcome scope bindings and hashes
// - gate.ts: decision gate policy, bindings, answer preparation, and reviewer/response validation
// - projection.ts: state projections, run listings, reports, and visit evidence redaction
// - submission.ts: submission preparation and validation, completion, and artifact mutation merging
// - run-verification.ts: stored Run verification, revision fences, and conflict continuations
// - checkpoint-flow.ts: checkpoint persistence, findings, and recovery-blocked continuations
// - finalization-flow.ts: finalization preview, refresh, confirmation, and clearing
// - phase-handoff-flow.ts: phase handoffs, upstream review, reopen, and protocol verification
// - runtime.ts: createWorkflowRuntime, action preparation, and the default runtime exports

export { withCheckedLocalModule } from "./local-checker.js";

export type {
  ManualWorkflowRunLocation,
  ResumeWorkflowRunOptions,
  RecoverWorkflowRunOptions,
  StartWorkflowRunOptions,
  StandaloneWorkflowRunLocation,
  WorkflowContinuation,
  WorkflowExecutionIdentity,
  WorkflowHandoff,
  WorkflowRunLocation,
  WorkflowRuntime,
  WorkflowRunRegistry,
  WorkflowRunRegistryEntry,
  WorkflowRunTarget,
  WorkflowStateProjection,
  WorkflowStateProjectionStatus,
  WorkflowDecisionSubmission,
  WorkflowMachineSubmission,
  WorkflowReceiptOutput,
  WorkflowReceiptRequirement,
  WorkflowStartRequirements,
  Submission,
  WorkflowSubmission,
} from "./types.js";

export type {
  WorkflowDecisionScope,
  WorkflowDecisionScopeEntry,
  WorkflowDecisionScopeReference,
  WorkflowDecisionScopeSelection,
  WorkflowDecisionScopeSelectionReference,
  WorkflowDecisionScopeSnapshot,
} from "../types.js";

export {
  validateWorkflowMachineVerification,
  verifyLocalCheckerResult,
} from "./verification.js";
export {
  workflowGateBinding,
  workflowGatePolicy,
  prepareWorkflowGateAnswer,
} from "./gate.js";
export {
  projectWorkflowState,
  listWorkflowRuns,
  writeWorkflowStateProjection,
  inspectWorkflowRun,
  readWorkflowRunReport,
} from "./projection.js";
export { validateWorkflowSubmission } from "./submission.js";
export { previewWorkflowFinalization } from "./finalization-flow.js";
export {
  requestWorkflowUpstreamReview,
  reopenWorkflowStage,
  withLocalReturnBudget,
  verifyWorkflowProtocol,
  projectWorkflowHandoff,
  previewPhaseHandoff,
} from "./phase-handoff-flow.js";
export {
  createWorkflowRuntime,
  startWorkflowRun,
  resumeWorkflowRun,
  submitWorkflowRun,
  recoverWorkflowRun,
} from "./runtime.js";

export { workflowRuntimeExecutionMatches } from "./compatibility.js";
export {
  workflowRuntimeReportEnvelope,
  workflowRuntimeContractOffer,
} from "./wire.js";
