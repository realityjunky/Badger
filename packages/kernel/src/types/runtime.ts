import type {
  WorkflowArtifactId,
  WorkflowArtifactLifetime,
  WorkflowArtifactPath,
  WorkflowArtifactProducer,
  WorkflowArtifactVersionId,
} from "./artifacts.js";
import type {
  DecisionScalar,
  WorkflowDecisionScopeSnapshot,
  WorkflowReviewerAttestation,
} from "./decision.js";

export interface WorkflowDecisionReceipt {
  upstreamReturn?: {
    destination: string;
    remaining: number;
    supersededAttempts: string[];
    spent?: Record<string, number>;
  };
  runId: string;
  revision: number;
  resultingRevision: number;
  actionId: string;
  decisionId: string;
  nodeId: string;
  cycleId: string | null;
  attemptId: string;
  choiceId: string;
  reviewer: WorkflowReviewerAttestation;
  inputs: Record<string, DecisionScalar>;
  rationale?: string;
  evidenceReferences?: string[];
  scope?: WorkflowDecisionScopeSnapshot;
  timestamp: string;
  protocolHash: string;
  packageHash: string;
  snapshotHash: string;
  verificationReceiptIds?: string[];
}

export interface WorkflowArtifactReceipt {
  artifactId: WorkflowArtifactId;
  /** The external root and the directory the Run bound it to; absent inside the Run root. */
  root?: { name: string; path: string };
  path: string;
  size: number;
  sha256: string;
  mtimeMs: number;
  producer: WorkflowArtifactProducer;
}

export interface WorkflowArtifactVersion {
  id: WorkflowArtifactVersionId;
  artifactId: WorkflowArtifactId;
  schemaId: string;
  lifetime: WorkflowArtifactLifetime;
  scopeId: string;
  contentHash: string;
  path: WorkflowArtifactPath;
  producer: WorkflowArtifactProducer;
  timestamp: string;
  receipt?: WorkflowArtifactReceipt;
}

export interface WorkflowArtifactSelection {
  artifactId: WorkflowArtifactId;
  versionId: WorkflowArtifactVersionId;
  runId: string;
  nodeId: string;
  cycleId: string | null;
  attemptId: string;
  actionId: string;
  revision: number;
  timestamp: string;
}
