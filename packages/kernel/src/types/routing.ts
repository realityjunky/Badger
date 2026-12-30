export type TransitionCondition = "success" | "failure" | "pause";

export interface WorkflowRoutingPredicate {
  field: string;
  equals: string;
}

export interface WorkflowRoutingConjunction {
  all: WorkflowRoutingPredicate[];
}

export type WorkflowRoutingCondition =
  | string
  | WorkflowRoutingPredicate
  | WorkflowRoutingPredicate[]
  | WorkflowRoutingConjunction;

export interface WorkflowRoutingField {
  id?: string;
  name?: string;
  values?: string[];
  allowedValues?: string[];
}

export interface WorkflowTransition {
  from: string;
  to: string | null;
  condition: TransitionCondition;
  when?: WorkflowRoutingCondition;
  maxReturns?: number;
}

export interface WorkflowCycleRepeatTransition {
  from: string;
  to: string;
}

export interface WorkflowCycleDefinition {
  key: string;
  entry: string;
  repeatTransitions: WorkflowCycleRepeatTransition[];
  maxInstances: number;
}

export interface WorkflowRoute {
  id: string;
  nodeOrder: string[];
  requiredOutputSchemas?: string[];
}

export interface WorkflowRouting {
  transitions: WorkflowTransition[];
  routes?: WorkflowRoute[];
  fields?: WorkflowRoutingField[] | Record<string, string[]>;
  routingFields?: WorkflowRoutingField[] | Record<string, string[]>;
}
