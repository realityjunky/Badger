import { runGateSchema, runSchema } from "@realityjunky/badger";
import type { z } from "zod";
import {
  workflowRuntimeSchemas,
  assertWorkflowRuntimeObservation,
  assertWorkflowRuntimeEvents,
  negotiateWorkflowRuntimeContract,
} from "@realityjunky/badger/runtime-contract";
export type RunGate = z.infer<typeof runGateSchema>;
export type Run = z.infer<typeof runSchema>;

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
