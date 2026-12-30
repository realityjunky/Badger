import type {
  WorkflowArtifactId,
  WorkflowArtifactProducer,
} from "./artifacts.js";

export type DecisionScalarType = "string" | "number" | "boolean";
export type DecisionScalar = string | number | boolean;

export interface WorkflowDecisionInputField {
  id: string;
  type: DecisionScalarType;
  required?: boolean;
  values?: DecisionScalar[];
  enum?: DecisionScalar[];
}

export interface WorkflowDecisionInputSchema {
  type: "object";
  fields: WorkflowDecisionInputField[];
}

export interface WorkflowRationalePolicy {
  required?: boolean;
}

export interface WorkflowReviewerPolicy {
  subjects?: string[];
  authorities?: string[];
}

export interface WorkflowReviewerAttestation {
  subject: string;
  authorities: string[];
}

export interface WorkflowDecisionChoice {
  id: string;
  label: string;
  to?: string | null;
  target?: string | null;
  transition?: string | null;
  inputs?: WorkflowDecisionInputSchema;
  routing?: Record<string, string>;
  eligibility?: {
    approvals: WorkflowApprovalRequirement[];
    outcomes: {
      nodeId: string;
      routing?: Record<string, string>;
      artifacts?: string[];
      evidence?: {
        field: string;
        key: string;
        equals: string | boolean;
        whenMissing?: boolean;
      }[];
    }[];
  };
}

export interface WorkflowDecisionDefinition {
  id: string;
  question: string;
  choices: WorkflowDecisionChoice[];
  inputs?: WorkflowDecisionInputSchema;
  rationale?: WorkflowRationalePolicy;
  reviewer?: WorkflowReviewerPolicy;
  scope?: WorkflowDecisionScope;
}

export interface WorkflowDecisionChoiceSummary {
  id: string;
  label: string;
  requiredInputs?: WorkflowDecisionInputSchema;
}

export interface WorkflowDecisionScopeEntry {
  id: string;
  required?: boolean;
}

export interface WorkflowDecisionScope {
  artifacts?: WorkflowDecisionScopeEntry[];
  evidence?: WorkflowDecisionScopeEntry[];
}

export interface WorkflowDecisionScopeReference {
  id: string;
  required: boolean;
  versionId: string;
  contentHash: string;
  producer: WorkflowArtifactProducer;
}

export interface WorkflowDecisionScopeSnapshot {
  artifacts: WorkflowDecisionScopeReference[];
  evidence: WorkflowDecisionScopeReference[];
}

export interface WorkflowDecisionScopeSelectionReference {
  id: string;
  versionId: string;
  contentHash: string;
  required?: boolean;
  producer?: WorkflowArtifactProducer;
}

export interface WorkflowDecisionScopeSelection {
  artifacts?: WorkflowDecisionScopeSelectionReference[];
  evidence?: WorkflowDecisionScopeSelectionReference[];
}

/** Requires a current, artifact-scoped human decision before this Node runs. */
export interface WorkflowApprovalRequirement {
  decisionId: string;
  choiceId: string;
  artifacts: WorkflowArtifactId[];
}
