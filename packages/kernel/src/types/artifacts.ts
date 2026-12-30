export type ValidationKind =
  | "evidence-only"
  | "artifact-exists"
  | "artifact-structured"
  | "semantic"
  | "state-transition";

export type WorkflowArtifactLifetime = "attempt" | "cycle" | "run";
export type WorkflowArtifactId = string;
export type WorkflowArtifactPath = string;
export type WorkflowArtifactVersionId = string;

export interface ArtifactSchema {
  id: string;
  kind: "file" | "directory" | "state" | "report";
  required: boolean;
  paths: string[];
  validations: ValidationKind[];
  lifetime?: WorkflowArtifactLifetime;
  verification?: "content" | "receipt";
  root?: string;
  requireCurrentAttempt?: boolean;
}

export interface EvidenceSchema {
  id: string;
  required: boolean;
}

/**
 * A named directory outside the Run root. The workflow declares only its
 * name and purpose; the host binds it to a directory when a Run starts.
 */
export interface ArtifactExternalRoot {
  description: string;
}

export interface OutputSchema {
  id: string;
  description: string;
  optional?: boolean;
  externalRoots?: Record<string, ArtifactExternalRoot>;
  artifacts: ArtifactSchema[];
  evidence: EvidenceSchema[];
}

export interface WorkflowArtifactProducer {
  runId: string;
  nodeId: string;
  cycleId: string | null;
  attemptId: string;
  actionId: string;
  revision: number;
}
