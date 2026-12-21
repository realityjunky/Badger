import type { WorkflowRunReport, WorkflowRunEvent } from "@realityjunky/badger";
import {
  workflowRuntimeSchemas,
  assertWorkflowRuntimeObservation,
  assertWorkflowRuntimeEvents,
  negotiateWorkflowRuntimeContract,
} from "@realityjunky/badger/runtime-contract";
import type {
  WorkflowDecisionSubmission,
  HumanDecision,
  WorkflowFinalizationPreview,
} from "@realityjunky/badger/workflow-runtime";
export interface RunGate {
  id: string;
  state: "open" | "answered" | "superseded";
  revision: number;
  pendingAction: NonNullable<
    WorkflowRunReport["continuation"]["pendingAction"]
  >;
  finalizationPreview: WorkflowFinalizationPreview | null;
  canAnswer: boolean;
  answer: {
    actorId: string;
    decision?: HumanDecision;
    answeredAt: string;
    submission: WorkflowDecisionSubmission;
  } | null;
}
export interface Run {
  provenance?: import("@realityjunky/badger").ProvenanceIndex;
  runtimeContract?: {
    contractVersion: number;
    capabilities: readonly string[];
  };
  id: string;
  workflowId: string;
  publicationId: string;
  packageHash: string;
  personId: string;
  personName: string;
  localRunId: string;
  hostLabel: string;
  agentHost: string;
  testRun: boolean;
  createdAt: string;
  updatedAt: string;
  lastSequence: number;
  execution?: WorkflowRunReport["projection"]["execution"];
  projection: WorkflowRunReport["projection"] | null;
  continuation: WorkflowRunReport["continuation"] | null;
  needsRecovery: boolean;
  integrityFindings: {
    code:
      "unattested-decision" | "event-sequence-gap" | "package-hash-mismatch";
    message: string;
    evidence: Record<string, unknown>;
    detectedAt: string;
  }[];
  recovery: {
    requestId: string;
    outcome: "settled" | "blocked";
    revision: number;
    lastSequence: number;
    reportedAt: string;
  } | null;
  events?: WorkflowRunEvent[];
  eventsTruncated?: boolean;
}

export function parseRun(run: Run, afterSequence = 0): Run {
  if (run.runtimeContract === undefined) return run;
  if (!negotiateWorkflowRuntimeContract(run.runtimeContract).compatible)
    throw new Error("Unsupported Run contract");
  const { projection, continuation } = run;
  if ((projection === null) !== (continuation === null))
    throw new Error("Incomplete Run observation");
  if (projection && continuation) {
    workflowRuntimeSchemas.projection.parse(projection);
    workflowRuntimeSchemas.continuation.parse(continuation);
    assertWorkflowRuntimeObservation(projection, continuation, {
      runId: run.localRunId,
      execution: run.execution,
    });
  }
  if (run.events) {
    workflowRuntimeSchemas.trajectory.parse({
      runId: run.localRunId,
      lastSequence: run.lastSequence,
      afterSequence,
      events: run.events,
    });
    assertWorkflowRuntimeEvents(
      run.events,
      run.localRunId,
      afterSequence,
      run.lastSequence,
      run.execution ?? projection?.execution,
    );
  }
  return run;
}
