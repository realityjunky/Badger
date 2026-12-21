import {
  parseWorkflowRuntimeReport,
  WorkflowRuntimeReportConflict,
  parseWorkflowRuntimeEvent,
  parseWorkflowRuntimeRecoveryNotice,
  type WorkflowExecutionIdentity,
} from "@realityjunky/badger/workflow-runtime";
import { RequestError } from "./http/errors.js";

function validated<Value>(read: () => Value) {
  try {
    return read();
  } catch (error) {
    if (error instanceof WorkflowRuntimeReportConflict)
      throw new RequestError(409, error.message);
    throw new RequestError(400, "Malformed bounded runtime read model");
  }
}

export const runEvent = (value: unknown, runId: string) =>
  validated(() => parseWorkflowRuntimeEvent(value, runId));
export const recoveryNotice = (value: unknown) =>
  validated(() => parseWorkflowRuntimeRecoveryNotice(value));
export function runReport(
  body: Record<string, unknown>,
  runId: string,
  execution: WorkflowExecutionIdentity,
) {
  return validated(() =>
    parseWorkflowRuntimeReport(
      {
        projection: body.projection,
        continuation: body.continuation,
        events: body.events,
        lastSequence: body.lastSequence,
        ...(body.finalizationPreview === undefined
          ? {}
          : { finalizationPreview: body.finalizationPreview }),
      },
      { runId, execution },
    ),
  );
}
