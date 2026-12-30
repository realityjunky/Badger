import type {
  WorkflowFinalizationBoundary,
  WorkflowFinalizationBoundaryPhase,
} from "./schema.js";

export type WorkflowFinalizationFault = (
  boundary: WorkflowFinalizationBoundary,
) => void | Promise<void>;

export interface WorkflowFinalizationFaultSelector {
  phase: WorkflowFinalizationBoundaryPhase;
  operationId?: string;
  path?: string;
}

let configuredFault: WorkflowFinalizationFault | undefined;

export class WorkflowFinalizationInjectedFaultError extends Error {
  constructor() {
    super("deterministic workflow finalization fault");
    this.name = "WorkflowFinalizationInjectedFaultError";
  }
}

export function setWorkflowFinalizationFaultForTests(
  selectorOrFault:
    WorkflowFinalizationFaultSelector | WorkflowFinalizationFault,
): void {
  if (typeof selectorOrFault === "function") {
    configuredFault = selectorOrFault;
    return;
  }
  configuredFault = (boundary) => {
    if (
      boundary.phase === selectorOrFault.phase &&
      (selectorOrFault.operationId === undefined ||
        boundary.operationId === selectorOrFault.operationId) &&
      (selectorOrFault.path === undefined ||
        boundary.path === selectorOrFault.path)
    ) {
      throw new WorkflowFinalizationInjectedFaultError();
    }
  };
}

export function clearWorkflowFinalizationFaultForTests(): void {
  configuredFault = undefined;
}

export async function invokeFault(
  boundary: WorkflowFinalizationBoundary,
): Promise<void> {
  const configured =
    process.env.BADGER_WORKFLOW_TEST_FINALIZATION_FAULT_BOUNDARY;
  const qualified = boundary.operationId
    ? `${boundary.phase}:${boundary.operationId}`
    : boundary.phase;
  if (configured === boundary.phase || configured === qualified) {
    throw new WorkflowFinalizationInjectedFaultError();
  }
  await configuredFault?.(boundary);
}
