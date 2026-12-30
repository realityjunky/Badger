import { z } from "zod";
import { workflowMachineSubmissionSchema as submission } from "../workflow-runtime/schema.js";
import type { WorkflowRuntime } from "../workflow-runtime/types.js";
import {
  envelope,
  localFolder,
  type OperationConfirmation,
  type OperationReplay,
} from "./contract.js";
import { decision, runtimeOperations } from "./runtime.js";

// Scripts bind the target and action before validating the normalized submission.
function script(
  file: "state" | "guard" | "handoff",
  command: string,
  method: keyof WorkflowRuntime,
  options: {
    input?: z.ZodType;
    output?: z.ZodType;
    confirmation?: OperationConfirmation;
    replay?: OperationReplay;
  } = {},
) {
  const base = runtimeOperations[method];
  return {
    ...base,
    ...options,
    id: "script." + file + "." + command,
    command,
    file,
    method,
    adapters: ["script"] as const,
  };
}
const machine = { input: submission, confirmation: "none" as const };
export const scriptOperations = {
  status: script("state", "status", "projectState"),
  report: script("state", "report", "readReport"),
  init: script("state", "init", "start"),
  resume: script("state", "resume", "resume"),
  recover: script("state", "recover", "recover"),
  next: script("state", "next", "inspect"),
  preview: script("state", "preview", "inspect", { output: envelope }),
  record: script("state", "record", "submit", machine),
  verifyAndRecord: script("state", "verify-and-record", "submit", machine),
  decide: script("state", "decide", "submit", { input: decision }),
  decision: script("state", "decision", "submit", { input: decision }),
  requestReturn: script("state", "request-return", "submit", {
    input: z.strictObject({ reportPath: localFolder }),
    confirmation: "none",
  }),
  reopen: script("state", "reopen-stage", "submit", {
    input: z.strictObject({ interpreter: localFolder }),
    replay: "receipt",
    confirmation: "deliver-only",
    output: envelope,
  }),
  verify: script("guard", "verify", "executionIdentity"),
  entry: script("guard", "entry", "inspect"),
  exit: script("guard", "exit", "submit", {
    input: submission,
    confirmation: "explicit",
  }),
  guardDecision: script("guard", "decision", "submit", { input: decision }),
  guardDecide: script("guard", "decide", "submit", { input: decision }),
  handoff: script("handoff", "handoff", "inspect", { output: envelope }),
} as const;
export function scriptUsage(name: keyof typeof scriptOperations) {
  const { file, command } = scriptOperations[name];
  return (
    "node scripts/workflow-" +
    file +
    ".mjs" +
    (file === "handoff" ? "" : " " + command)
  );
}
export function scriptInputSchema(name: keyof typeof scriptOperations) {
  return z.toJSONSchema(scriptOperations[name].input, {
    target: "draft-07",
    reused: "ref",
  });
}

export const scriptOperationNames = Object.values(scriptOperations).map(
  (op) => op.command,
);
