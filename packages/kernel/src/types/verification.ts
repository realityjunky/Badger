import type { RuntimeIdentity } from "../engine/types.js";
import type {
  WorkflowArtifactId,
  WorkflowArtifactProducer,
  WorkflowArtifactVersionId,
} from "./artifacts.js";
import type {
  WorkflowDecisionScope,
  WorkflowDecisionScopeSelection,
  WorkflowDecisionScopeSnapshot,
} from "./decision.js";

export type WorkflowVerificationKind =
  "automated-check" | "static-inspection" | "manual-evidence";
export type WorkflowVerificationStatus =
  "passed" | "failed" | "skipped" | "blocked";

export interface WorkflowVerificationEvidence {
  summary: string;
  outputHash: string;
  durationMs: number;
  truncated: boolean;
}

export interface WorkflowVerificationRequirement {
  id?: string;
  role: string;
  kind: WorkflowVerificationKind | WorkflowVerificationKind[];
  scope?: WorkflowDecisionScope;
  requireContentSnapshot?: boolean;
  verifierPin?: WorkflowVerifierPin;
  localChecker?: WorkflowLocalChecker;
}

export interface WorkflowLocalChecker {
  path: string;
  sha256: string;
  verify: string;
  beforeNative?: string;
  resultArgument?: string;
  dispatch?: string;
  dependencies?: { path: string; sha256: string }[];
  parameters?: Record<string, string>;
  outcomes?: WorkflowCheckerOutcome[];
}

export interface WorkflowCheckerOutcome {
  id: string;
  evidence: string[];
  artifacts: string[];
  routing?: Record<string, string>;
  next: string | null;
  fixture: string;
}

export interface WorkflowVerifierPin {
  sha256: string;
  /** Ed25519 public key in lowercase hexadecimal SPKI DER. */
  publicKey: string;
}

export interface WorkflowVerificationArtifactReference {
  artifactId: WorkflowArtifactId;
  versionId: WorkflowArtifactVersionId;
  contentHash: string;
  producer: WorkflowArtifactProducer;
}

interface WorkflowVerificationReceiptFields {
  schemaVersion: 1;
  receiptId: string;
  receiptHash: string;
  receiptKind: WorkflowVerificationKind;
  status: WorkflowVerificationStatus;
  requirementId: string;
  role: string;
  runId: string;
  revision: number;
  actionId: string;
  nodeId: string;
  cycleId: string | null;
  attemptId: string;
  execution: RuntimeIdentity;
  protocolHash: string;
  packageHash: string;
  snapshotHash: string;
  scopeHash: string;
  contentSnapshotHash: string | null;
  candidateArtifacts: WorkflowVerificationArtifactReference[];
  verifierSubject: string;
  provider: string;
  issuedAt: string;
  evidenceHash: string;
  truncated: boolean;
}

export interface WorkflowVerificationReceiptReference extends WorkflowVerificationReceiptFields {
  kind: "workflow-verification-receipt-reference";
}

export interface WorkflowVerificationReceipt extends WorkflowVerificationReceiptFields {
  kind: "workflow-verification-receipt";
  scope: WorkflowDecisionScopeSnapshot;
  evidence: WorkflowVerificationEvidence;
  verifierSignature?: string;
}

export interface WorkflowVerificationReceiptProposal {
  kind: WorkflowVerificationKind;
  status: WorkflowVerificationStatus;
  requirementId?: string;
  role?: string;
  scope?: WorkflowDecisionScopeSelection;
  artifactVersions?: Record<WorkflowArtifactId, WorkflowArtifactVersionId>;
  contentSnapshotHash?: string | null;
  verifierSubject?: string;
  verifier?: string;
  provider?: string;
  providerId?: string;
  evidence?: WorkflowVerificationEvidence;
  summary?: string;
  outputHash?: string;
  durationMs?: number;
  truncated?: boolean;
  verifierSignature?: string;
}

export interface WorkflowVerificationSubmission {
  proposals?: WorkflowVerificationReceiptProposal[];
  receiptIds?: string[];
}

export interface WorkflowVerificationPolicy {
  maxSummaryBytes: number;
  maxEvidenceBytes: number;
}
