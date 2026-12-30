import type { OutputSchema, ValidationKind } from "./artifacts.js";
import type {
  WorkflowApprovalRequirement,
  WorkflowDecisionDefinition,
} from "./decision.js";
import type { WorkflowDurabilityProfile } from "./durability.js";
import type { WorkflowFinalizationDefinition } from "./finalization.js";
import type {
  WorkflowCycleDefinition,
  WorkflowRoute,
  WorkflowRouting,
  WorkflowRoutingPredicate,
  WorkflowTransition,
} from "./routing.js";
import type { WorkflowVerificationRequirement } from "./verification.js";

export type CreatorIntent = "new-skill" | "upgrade-existing";

export type NodeKind =
  "control" | "producer" | "action" | "decision" | "handoff" | "guardrail";
export type NodeOperation = "require" | "augment" | "override" | "disable";
export type BindingOperation = "default" | NodeOperation;
export type Enforcement =
  "guarded" | "handoff-guarded" | "evidence-only" | "advisory";

export interface BindingInput {
  skill: string;
  operation?: BindingOperation;
  reason?: string;
  scope?: "main" | "handoff" | "review";
  enforcement?: Enforcement;
}

export interface Binding extends Required<Pick<BindingInput, "skill">> {
  operation: BindingOperation;
  scope: "main" | "handoff" | "review";
  enforcement: Enforcement;
  reason?: string;
}

export interface Guardrail {
  id: string;
  label: string;
  validation: ValidationKind;
  prerequisite?:
    | { factId: string; statement: string }
    | { platformRule: "verification.verifierPin" | "approvalRequirements" };
  verification?: WorkflowVerificationRequirement;
}

export interface NodeTemplate {
  nativeReopen?: {
    skillHash: string;
    entrypoint: string;
    root: string;
    absentPaths: string[];
    fixedArtifacts?: string[];
    settings: { path: string; flags: string[] };
  };
  returnCheckpoint?: WorkflowReturnCheckpoint;
  id: string;
  label: string;
  kind: NodeKind;
  responsibility: string;
  implementation: BindingInput & {
    operation: BindingOperation;
    scope: "main" | "handoff" | "review";
  };
  requiredSkillCalls?: BindingInput[];
  augmentations?: BindingInput[];
  satisfies?: string[];
  disabled?: boolean;
  optional?: boolean;
  operations: NodeOperation[];
  outputSchemas: string[];
  guardrails: Guardrail[];
  decision?: WorkflowDecisionDefinition;
  approvalRequirements?: WorkflowApprovalRequirement[];
}

export interface WorkflowReturnCheckpoint {
  gate: string;
  when: WorkflowRoutingPredicate;
  outputSchema: string;
  trigger?: {
    artifact: string;
    logArtifact: string;
    resultKey: string;
    passedKey: string;
    latestBy?: string;
    runnerChange?: { path: string; scopeArtifact: string; runnerKey: string };
  };
  budget?: {
    logArtifact: string;
    decisionId: string;
    scopeInput: string;
    counters: {
      id: string;
      present: string[];
      absent: string[];
      operations: string[];
      limits: Record<string, number>;
    }[];
  };
}

export interface NodePatch {
  implementation?: BindingInput;
  requiredSkillCalls?: BindingInput[];
  augmentations?: BindingInput[];
  outputSchemas?: string[];
  satisfies?: string[];
  disabled?: boolean;
}

export interface PhaseHandoffs {
  version: 1;
  dispatch: string;
  phases: { id: string; nodes: string[] }[];
  boundaries: {
    id: string;
    node: string;
    artifact: string;
    attachesTo?: string;
    requiredDecisions: { decisionId: string; choiceId: string }[];
  }[];
  terminals: { node: string; choiceId?: string; evidence?: string }[];
  fresh: { id: string; firstNode: string };
  intake: {
    id: string;
    firstNode: string;
    boundary: string;
    artifact: string;
    maxSources: number;
    maxBytes: number;
    reconcile: string;
    review: string;
    accept: string;
    prepare: string;
    authorize: string;
    proceed: string;
    destination: string;
    forbiddenReturns: string[];
  };
}

export interface WorkflowInput {
  phaseHandoffs?: PhaseHandoffs;
  kind: "workflow-kernel";
  name: string;
  nodeSkillPrefix?: string;
  goal: string;
  nodes?: Record<string, NodePatch>;
  customNodes: NodeTemplate[];
  outputSchemas?: OutputSchema[];
  routing?: WorkflowRouting;
  cycles?: WorkflowCycleDefinition[];
  capabilities?: WorkflowProtocolCapabilities;
  finalization?: WorkflowFinalizationDefinition;
}

export type WorkflowProtocolCapability =
  | "conditional-routing"
  | "revisioned-attempts"
  | "decision-nodes"
  | "bounded-cycles"
  | "bounded-returns"
  | "verified-phase-handoffs"
  | "versioned-artifacts";

export interface WorkflowProtocolCapabilities {
  version: 3;
  features: WorkflowProtocolCapability[];
  durability?: WorkflowDurabilityProfile;
}

export interface NodeProtocol extends Omit<
  NodeTemplate,
  | "implementation"
  | "requiredSkillCalls"
  | "augmentations"
  | "satisfies"
  | "disabled"
> {
  implementation: Binding;
  requiredSkillCalls: Binding[];
  augmentations: Binding[];
  satisfies: string[];
  disabled: boolean;
}

export interface WorkflowProtocol {
  schemaVersion: 1 | 2;
  phaseHandoffs?: PhaseHandoffs;
  kind: "workflow-kernel";
  name: string;
  nodeSkillPrefix?: string;
  goal: string;
  nodes: NodeProtocol[];
  edges: WorkflowTransition[];
  outputSchemas: OutputSchema[];
  capabilities?: WorkflowProtocolCapabilities;
  finalization?: WorkflowFinalizationDefinition;
  routing?: WorkflowRouting;
  cycles?: WorkflowCycleDefinition[];
  state: {
    kind: "workflow-run";
    statePath: string;
    currentNodeField: "currentNode";
    completedNodesField: "completedNodes";
    evidenceField: "evidence";
  };
  evals: Array<{
    id: "workflow-route-conformance";
    expectedNodeOrder: string[];
    expectedRoutes?: WorkflowRoute[];
    requiredOutputSchemas: string[];
  }>;
}

export interface NormalizedWorkflow {
  input: WorkflowInput;
  protocol: WorkflowProtocol;
  requiredSkills: string[];
  sourceSkills: string[];
}
