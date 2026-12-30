import { z } from "zod";
import { workflowMachineSubmissionSchema as submission } from "../workflow-runtime/schema.js";
import type { WorkflowRuntime } from "../workflow-runtime/types.js";
import {
  contract,
  continuation,
  envelope,
  execution,
  id,
  local,
  localFolder,
  projection,
  report,
  startRequirements,
  type OperationConfirmation,
  type OperationContract,
  type OperationReplay,
} from "./contract.js";

const location = z.union([
  localFolder,
  z.strictObject({ kind: z.literal("manual"), runRoot: localFolder }),
  z.strictObject({ kind: z.literal("standalone"), ...local }),
]);
const protocol = z.object({ nodes: z.array(envelope) }).passthrough();
export const decision = z
  .object({
    kind: z.literal("decision"),
    actionId: id,
    revision: z.number().int().nonnegative(),
    choiceId: id,
    reviewer: envelope,
  })
  .passthrough();

function runtime(
  name: keyof WorkflowRuntime,
  input: z.ZodType,
  output: z.ZodType,
  replay: OperationReplay = "read",
  confirmation: OperationConfirmation = "none",
) {
  return contract(
    "runtime." + name,
    "WorkflowRuntime",
    input,
    output,
    "local-run",
    confirmation,
    replay,
    ["kernel"],
  );
}
export const runtimeOperations = {
  executionIdentity: runtime("executionIdentity", protocol, execution),
  startRequirements: runtime("startRequirements", protocol, startRequirements),
  listRuns: runtime("listRuns", localFolder, z.array(projection.passthrough())),
  inspect: runtime("inspect", location, continuation.nullable()),
  projectState: runtime("projectState", location, projection.nullable()),
  readReport: runtime(
    "readReport",
    z.strictObject({
      target: location,
      afterSequence: z.number().int().nonnegative().optional(),
    }),
    report.nullable(),
  ),
  start: runtime(
    "start",
    z
      .object({
        protocol,
        location: location.optional(),
        runRoot: localFolder.optional(),
      })
      .passthrough()
      .refine((value) => !!value.location || !!value.runRoot),
    continuation,
    "run-id",
    "explicit",
  ),
  resume: runtime(
    "resume",
    z
      .object({ target: location, confirmations: z.array(id).optional() })
      .passthrough(),
    continuation,
    "revision-action",
  ),
  recover: runtime(
    "recover",
    z
      .object({
        target: location,
        rollbackFinalization: z.boolean().optional(),
      })
      .passthrough(),
    continuation,
    "receipt",
    "explicit",
  ),
  submit: runtime(
    "submit",
    z.union([submission, decision]),
    continuation,
    "revision-action",
    "local-decision",
  ),
} satisfies Record<keyof WorkflowRuntime, OperationContract>;

export const workflowRuntimeOperationNames = Object.keys(
  runtimeOperations,
) as Array<keyof typeof runtimeOperations>;
