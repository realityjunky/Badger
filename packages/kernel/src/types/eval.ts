import type { AuthoringCrossValidationResult } from "../authoring/types.js";
import type { RuntimeIdentity } from "../engine/types.js";
import type { WorkflowDurabilityCapability } from "./durability.js";
import type { WorkflowTransition } from "./routing.js";

export interface EvalReport {
  schemaVersion: 1;
  hash: string;
  passed: boolean;
  checks: Array<{ id: string; passed: boolean; detail: string }>;
  authoringCrossValidation?: AuthoringCrossValidationResult;
  runtime?: WorkflowRuntimeCertificationEvidence;
  mcp?: WorkflowMcpCertificationEvidence;
}

export interface WorkflowMcpCertificationEvidence {
  authority: "BadgerMCP";
  mode: "mcp";
  generatedPackageHash: string;
  evaluatedPackageStarted: boolean;
  toolCalls: string[];
  completed: boolean;
  rootBindingRequired: boolean;
  refusedStartRegisteredNothing: boolean;
  receiptRootVerified: boolean;
  skippedNodeRefused: boolean;
  missingCompletionRefused: boolean;
  illegalRouteRefused: boolean;
  exhaustedCycleRefused: boolean;
}

export type WorkflowRuntimeIdentityEvidence = RuntimeIdentity;

export interface WorkflowRuntimeCertificationEvidence {
  authority: "WorkflowRuntime";
  phase2Applicable?: boolean;
  generatedPackageHash: string;
  identity: WorkflowRuntimeIdentityEvidence;
  declaredNodeOrder: string[];
  compiledNodeOrder: string[];
  observedNodeOrder: string[];
  runId: string;
  reverseRunId: string;
  recoveryCount: number;
  recovered: boolean;
  completed: boolean;
  identityConsistent: boolean;
  guardVerified: boolean;
  handoffConsistent: boolean;
  entryAdapterStarted: boolean;
  compatibilityAdapterResumed: boolean;
  freshProcessRecovered: boolean;
  publicRuntimeCompleted: boolean;
  reverseAdapterCompleted: boolean;
  phase3?: WorkflowRuntimeRevisionedCertificationEvidence;
  phase4?: WorkflowRuntimeDurabilityCertificationEvidence;
  artifactReceipts?: WorkflowRuntimeArtifactReceiptCertificationEvidence;
  workflowExecution?: WorkflowExecutionEvidence;
}

export interface WorkflowCheckerCase {
  nodeId: string;
  requirementId: string;
  outcomeId: string;
}

export interface WorkflowCheckerObservation extends WorkflowCheckerCase {
  generatedPackageHash: string;
  nativeReceiptHash: string | null;
  missingReceiptRejected: boolean;
  changedReceiptRejected: boolean;
  fromRevision: number;
  toRevision: number;
  transitions: {
    from: string;
    to: string | null;
    routing?: Record<string, string>;
  }[];
  receiptHash: string;
  artifacts: { id: string; sha256: string }[];
  effects: number;
  recoveryChecked: boolean;
  staleAuthorizationRejected: boolean;
  changedEvidenceRejected: boolean;
  wrongAttemptRejected: boolean;
}

export interface WorkflowExecutionEvidence {
  contractVersion: 2;
  generatedPackageHash: string;
  status: "certified" | "failed" | "no-local-checkers";
  declaredNodes: string[];
  declaredOutcomes: (WorkflowCheckerCase & {
    next: string | null;
    routing: Record<string, string>;
    bindings: WorkflowEvidenceBinding[];
  })[];
  untestedRoutes: WorkflowTransition[];
  untestedNodes: string[];
  untestedOutcomes: WorkflowCheckerCase[];
  observations: WorkflowCheckerObservation[];
}

export interface WorkflowEvidenceBinding {
  field: string;
  producer: "checker" | "WorkflowRuntime" | "Operator" | "prior-completion";
  channel: string;
}

export interface WorkflowRuntimeArtifactReceiptCertificationEvidence {
  status: "certified" | "failed";
  generatedPackageHash: string;
  fixtureName: string;
  externalRoot: boolean;
  rootBindingRequired: boolean;
  largeFile: boolean;
  completionEvidence: boolean;
  staleRejected: boolean;
  containmentRejected: boolean;
  legacyRunRoot: boolean;
  freshProcessRecovered: boolean;
  sourceIntegrity: boolean;
}

export const WORKFLOW_RUNTIME_DURABILITY_NEGATIVE_CASES = [
  "stale-local-lock",
  "unknown-lock",
  "changed-journal-identity",
  "checkpoint-mismatch",
  "stale-verification-receipt",
  "content-drift",
  "snapshot-overflow",
  "snapshot-instability",
  "repair-stagnation",
  "override-exhaustion",
  "finalization-rollback",
  "ambiguous-finalization",
  "legacy-run-compatibility",
] as const;

export type WorkflowRuntimeDurabilityNegativeCase =
  (typeof WORKFLOW_RUNTIME_DURABILITY_NEGATIVE_CASES)[number];

export interface WorkflowRuntimeDurabilityCertificationEvidence {
  status: "certified" | "failed";
  fixtureName: string;
  generatedPackageHash: string;
  evaluatedPackageHash: string;
  fixturePackageHash: string;
  identity: WorkflowRuntimeIdentityEvidence;
  declaredCapabilities: WorkflowDurabilityCapability[];
  runId: string;
  reverseRunId: string;
  manualRunId: string;
  standaloneRunId: string;
  lifecycle: {
    machineWork: boolean;
    persistedDecision: boolean;
    versionedArtifacts: boolean;
    verificationRequirement: boolean;
    contentSnapshot: boolean;
    contentDrift: boolean;
    repairEpisode: boolean;
    verifiedCheckpoint: boolean;
    finalizationPreview: boolean;
    finalizationConfirmed: boolean;
    finalReceipt: boolean;
  };
  locations: {
    manual: boolean;
    standalone: boolean;
    equivalent: boolean;
  };
  adapters: {
    generatedToPublic: boolean;
    publicToGenerated: boolean;
    thin: boolean;
    projectionsConsistent: boolean;
  };
  freshProcess: {
    pendingAction: boolean;
    decision: boolean;
    checkpoint: boolean;
    finalization: boolean;
    terminal: boolean;
    crashBoundaries: boolean;
    converged: boolean;
  };
  transitionJournalCrashBoundaries: Record<string, boolean>;
  finalizationCrashBoundaries: Record<string, boolean>;
  concurrency: {
    identical: {
      oneAccepted: boolean;
      oneConflict: boolean;
      noDuplicateOutcome: boolean;
      noDuplicateEvent: boolean;
      noDuplicateReceipt: boolean;
      noDuplicateNextAction: boolean;
    };
    conflicting: {
      oneAccepted: boolean;
      oneConflict: boolean;
      noDuplicateOutcome: boolean;
      noDuplicateEvent: boolean;
      noDuplicateReceipt: boolean;
      noDuplicateNextAction: boolean;
    };
  };
  identities: {
    protocol: boolean;
    package: boolean;
    snapshot: boolean;
    resolver: boolean;
    durabilityProfile: boolean;
    schema: boolean;
    catalog: boolean;
    nodeAction: boolean;
    cycleAttempt: boolean;
    contentSnapshot: boolean;
    verificationReceipt: boolean;
    checkpoint: boolean;
    finalizationTransaction: boolean;
    finalizationReceipt: boolean;
    generatedPackageTree: boolean;
  };
  negativeCases: Record<WorkflowRuntimeDurabilityNegativeCase, boolean>;
  allNegativeCases: boolean;
  generatedAdaptersThin: boolean;
  legacyRunUnchanged: boolean;
  sourceIntegrity: boolean;
  completed: boolean;
}

export const WORKFLOW_RUNTIME_REVISIONED_NEGATIVE_CASES = [
  "stale-revision",
  "unrelated-action",
  "wrong-node",
  "wrong-cycle",
  "wrong-attempt",
  "invalid-choice",
  "unauthorized-reviewer",
  "missing-input",
  "missing-rationale",
  "stale-evidence-scope",
  "content-drift",
  "exact-replay",
  "cross-run-copy",
  "route-ambiguity",
  "route-no-match",
  "exhausted-cycle",
] as const;

export type WorkflowRuntimeRevisionedNegativeCase =
  (typeof WORKFLOW_RUNTIME_REVISIONED_NEGATIVE_CASES)[number];

export interface WorkflowRuntimeRevisionedIdentityEvidence extends WorkflowRuntimeIdentityEvidence {
  capabilityVersion: 3;
  resolverHash: string;
}

export interface WorkflowRuntimeRevisionedCertificationEvidence {
  status: "certified" | "failed";
  fixtureName: string;
  generatedPackageHash: string;
  evaluatedPackageHash: string;
  fixturePackageHash: string;
  identity: WorkflowRuntimeRevisionedIdentityEvidence;
  expectedVisitOrder: string[];
  observedVisitOrder: string[];
  runId: string;
  reverseRunId: string;
  manualRunId: string;
  standaloneRunId: string;
  recoveryCount: number;
  dispositions: {
    continue: boolean;
    awaitUser: boolean;
    blocked: boolean;
    done: boolean;
  };
  recovery: {
    pendingMachine: boolean;
    awaitingDecision: boolean;
    acceptedBranch: boolean;
    afterScopedReceipt: boolean;
    betweenCycles: boolean;
    terminal: boolean;
    freshProcess: boolean;
  };
  branch: {
    conditional: boolean;
    selected: string;
    defaultRoute: boolean;
    terminalChoice: boolean;
  };
  cycle: {
    declared: boolean;
    repeatTransition: boolean;
    repeatedNodeVisits: number;
    instances: number;
    budgetRejected: boolean;
  };
  attempts: {
    rework: boolean;
    retryStable: boolean;
    uniqueVisits: boolean;
  };
  artifacts: {
    attemptVersion: boolean;
    runVersion: boolean;
    carryForward: boolean;
    immutable: boolean;
  };
  decisions: {
    authorized: boolean;
    receiptCount: number;
    scopeBound: boolean;
    replayRejected: boolean;
  };
  entryDirections: {
    generatedToPublic: boolean;
    publicToGenerated: boolean;
    manualStandalone: boolean;
  };
  negativeCases: Record<WorkflowRuntimeRevisionedNegativeCase, boolean>;
  allNegativeCases: boolean;
  generatedAdaptersThin: boolean;
  identityReconciled: boolean;
  projectionsConsistent: boolean;
  sourceIntegrity: boolean;
  completed: boolean;
}

export {
  WORKFLOW_RUNTIME_REVISIONED_NEGATIVE_CASES as WORKFLOW_RUNTIME_PHASE3_NEGATIVE_CASES,
  WORKFLOW_RUNTIME_DURABILITY_NEGATIVE_CASES as WORKFLOW_RUNTIME_PHASE4_NEGATIVE_CASES,
  type WorkflowRuntimeRevisionedNegativeCase as WorkflowRuntimePhase3NegativeCase,
  type WorkflowRuntimeRevisionedIdentityEvidence as WorkflowRuntimePhase3IdentityEvidence,
  type WorkflowRuntimeRevisionedCertificationEvidence as WorkflowRuntimePhase3CertificationEvidence,
  type WorkflowRuntimeDurabilityNegativeCase as WorkflowRuntimePhase4NegativeCase,
  type WorkflowRuntimeDurabilityCertificationEvidence as WorkflowRuntimePhase4CertificationEvidence,
};
