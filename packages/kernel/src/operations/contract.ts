import { z } from "zod";
import hostIds from "../host-ids.json" with { type: "json" };
import { SKILL_SCRIPT_SIDE_EFFECTS } from "../types/authoring.js";
import { WORKFLOW_RUN_SNAPSHOT_BOUNDS } from "../workflow-runtime/limits.js";
import { workflowRuntimeSchemas } from "../workflow-runtime/schema.js";

export type OperationProfile = "engineer" | "expert" | "operator";
export type OperationAuthority =
  "WorkflowRuntime" | "kernel" | "service" | "installer";
export type OperationConfirmation =
  | "none"
  | "explicit"
  | "preview-digest"
  | "signed-in-person"
  | "deliver-only"
  | "person-instruction"
  | "local-decision";
export type OperationReplay =
  | "read"
  | "request-id"
  | "run-id"
  | "revision-action"
  | "lease-revision"
  | "preview-once"
  | "receipt"
  | "no-automatic-retry";
export type OperationAdapter =
  "mcp" | "http" | "script" | "dashboard" | "kernel" | "hosts" | "cli";
export interface OperationContract {
  schemaRevision: 1;
  id: string;
  authority: OperationAuthority;
  input: z.ZodType;
  output: z.ZodType;
  inputBytes: number;
  outputBytes: number;
  permission: string;
  capability: string;
  confirmation: OperationConfirmation;
  replay: OperationReplay;
  redaction: "authorized-result" | "local-only" | "bounded-observation";
  findings: "workflow-findings" | "service-error" | "host-error";
  adapters: readonly OperationAdapter[];
  compatibility: "runtime-v1" | "service-v1" | "host-plan-v1";
}
export interface OperationInventoryEntry extends OperationContract {
  humanOnly: boolean;
}
export const runLimits = WORKFLOW_RUN_SNAPSHOT_BOUNDS;
export const envelope = z.record(z.string(), z.unknown());
export const result = z.union([envelope, z.array(envelope), z.null()]);
const operationBounds = 32 * 1024 * 1024;
export const mcpResultBytes = 16 * 1024 * 1024;
export function contract(
  id: string,
  authority: OperationAuthority,
  input: z.ZodType,
  output: z.ZodType,
  permission: string,
  confirmation: OperationConfirmation,
  replay: OperationReplay,
  adapters: OperationAdapter[],
): OperationContract {
  const runtime = authority === "WorkflowRuntime",
    host = authority === "installer";
  return {
    id,
    schemaRevision: 1,
    authority,
    input,
    output,
    permission,
    confirmation,
    replay,
    adapters,
    capability: permission,
    inputBytes: runtime ? runLimits.maxReportRequestBytes : operationBounds,
    outputBytes:
      adapters.includes("mcp") && adapters.length === 1
        ? mcpResultBytes
        : runtime
          ? runLimits.maxReportRequestBytes
          : operationBounds,
    redaction: host
      ? "local-only"
      : runtime
        ? "bounded-observation"
        : "authorized-result",
    findings: host
      ? "host-error"
      : runtime
        ? "workflow-findings"
        : "service-error",
    compatibility: host
      ? "host-plan-v1"
      : runtime
        ? "runtime-v1"
        : "service-v1",
  };
}
export const operationHosts = hostIds as unknown as readonly [
  string,
  ...string[],
];
export const installationScopes = ["project", "user"] as const;

export const hash = z.string().regex(/^[a-f0-9]{64}$/u);
export const id = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/u);
export const context = { workflowId: id, versionId: id };
export const question = { ...context, questionId: id };
export const answer = {
  ...question,
  revision: z.number().int().min(0),
  questionRevision: z.number().int().min(1),
};
// The service validates each value against the question's answer type.
export const answerValue = z.union([
  z.string().max(4000),
  z.array(z.string().max(4000)).max(100),
  z.boolean(),
  z.number(),
  z.array(z.array(z.string().max(4000)).max(20)).max(100),
  z.null(),
]);

export const local = { projectRoot: z.string().min(1).max(4096), runId: id };
export const publication = {
  workflowId: id,
  publicationId: id,
  packageHash: hash,
};

export const job = { ...context, jobId: id };
export const localFolder = z.string().min(1).max(4096);
export const folder = { ...job, folder: localFolder };

const pin = { skillId: id, hash };
export const selection = {
  ...pin,
  revision: z.number().int().nonnegative(),
  correctionId: hash.optional(),
};
export const text = z.string().max(8000);
export const change = z.object({
  path: z.string().min(1).max(1024),
  effects: z.array(z.enum(SKILL_SCRIPT_SIDE_EFFECTS)),
  rationale: text,
  conditionalBehavior: text,
  uncertainty: text.nullable(),
  uncertaintyAnswer: text,
  evidence: z
    .array(
      z.object({
        path: z.string().min(1),
        fileHash: hash,
        startLine: z.number().int().min(1),
        endLine: z.number().int().min(1),
      }),
    )
    .max(50),
});

export const hostTargetSchema = z
  .object({
    host: z.enum(operationHosts),
    scope: z.enum(installationScopes),
    projectRoot: z.string().min(1).max(4096),
    homeRoot: z.string().min(1).max(4096),
    skillsDir: z.string().min(1).max(4096).optional(),
    mcpJson: z.string().min(1).max(4096).optional(),
  })
  .strict();

export const target = hostTargetSchema;
export const recordIdentity = z.string().min(1).max(512);
export const {
  execution,
  projection,
  continuation,
  report,
  startRequirements,
} = workflowRuntimeSchemas;
