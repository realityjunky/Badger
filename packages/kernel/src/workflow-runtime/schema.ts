import type { HumanDecisionPreview } from "./human-decision.js";
import { canonicalJson } from "../canonical-json.js";
import { workflowRunSnapshotBoundViolation } from "./report-bounds.js";
import type { WorkflowRunReport, WorkflowExecutionIdentity } from "./types.js";
import { z } from "zod";
import { WORKFLOW_RUNTIME_CAPABILITIES } from "./wire.js";
import {
  WORKFLOW_RUNTIME_CONTRACT_VERSION,
  WORKFLOW_PACKAGE_SCHEMA_VERSION,
} from "./versions.js";
export function canonicalHumanDecision(preview: HumanDecisionPreview) {
  return canonicalJson(preview);
}
export { negotiateWorkflowRuntimeContract } from "./wire.js";
import {
  WORKFLOW_FINDING_CODES,
  WORKFLOW_FINDING_CATALOG_VERSION,
  WORKFLOW_FINDING_REQUIRED_ACTIONS,
  WORKFLOW_FINDING_SEVERITIES,
  WORKFLOW_FINDING_OPERATION_IDS,
  MAX_WORKFLOW_FINDINGS,
  MAX_WORKFLOW_FINDING_PATH_LENGTH,
  MAX_WORKFLOW_FINDING_MESSAGE_LENGTH,
  MAX_WORKFLOW_FINDING_OPERATION_ARG_LENGTH,
  MAX_WORKFLOW_FINDING_OPERATION_ARGS,
  MAX_WORKFLOW_FINDINGS_ENCODED_BYTES,
} from "./catalog.js";
import { WORKFLOW_RUN_SNAPSHOT_BOUNDS as bounds } from "./limits.js";

const version = z.literal(1);
const id = z.string().min(1).max(bounds.maxIdentifierLength);
const wireId = z.string().regex(/^[A-Za-z0-9_-]{1,200}$/u);
const text = z.string().max(bounds.maxTextLength);
const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const count = z.number().int().nonnegative();
const timestamp = z
  .string()
  .min(1)
  .max(64)
  .refine((value) => Number.isFinite(Date.parse(value)));
const strings = z.array(z.string());
const map = z.record(z.string(), z.string());
const fields = z.record(z.string(), z.unknown());
const scalar = z.union([z.string(), z.number(), z.boolean()]);
const list = <Value extends z.ZodType>(value: Value) =>
  z.array(value).max(bounds.maxListEntries);
const hashes = { protocolHash: hash, packageHash: hash, snapshotHash: hash };
const baseIdentity = {
  ...hashes,
  nodeToStep: z.record(id, id),
  capabilityVersion: z.literal(3).optional(),
  resolverHash: hash.optional(),
  findingCatalogVersion: version.optional(),
  durabilityProfile: z
    .strictObject({
      version,
      capabilities: strings,
      bounds: z.record(id, count),
      schemaVersions: z.record(id, version),
      findingCatalogVersion: version,
      repair: fields.optional(),
      repairPolicy: fields.optional(),
      snapshotPolicy: fields.optional(),
      verificationPolicy: fields.optional(),
    })
    .optional(),
};
const pin = {
  runtimeBuildId: z.string().regex(/^[A-Za-z0-9][A-Za-z0-9.+_-]{0,199}$/u),
  runtimeContractVersion: z.literal(WORKFLOW_RUNTIME_CONTRACT_VERSION),
  protocolSchemaVersion: z.union([version, z.literal(2)]),
  packageSchemaVersion: z.literal(WORKFLOW_PACKAGE_SCHEMA_VERSION),
  compatibilityPolicy: z.literal("pinned-v1"),
};
const execution = z.union([
  z.strictObject({ ...baseIdentity, ...pin, findingCatalogVersion: version }),
  z.strictObject(baseIdentity),
]);
const operation = z.strictObject({
  id: z.enum(WORKFLOW_FINDING_OPERATION_IDS),
  args: z
    .array(z.string().min(1).max(MAX_WORKFLOW_FINDING_OPERATION_ARG_LENGTH))
    .max(MAX_WORKFLOW_FINDING_OPERATION_ARGS),
});
const finding = z.strictObject({
  catalogVersion: z.literal(WORKFLOW_FINDING_CATALOG_VERSION),
  code: z.enum(WORKFLOW_FINDING_CODES),
  severity: z.enum(WORKFLOW_FINDING_SEVERITIES),
  message: z.string().min(1).max(MAX_WORKFLOW_FINDING_MESSAGE_LENGTH),
  requiredAction: z.enum(WORKFLOW_FINDING_REQUIRED_ACTIONS),
  requiresUserDecision: z.boolean(),
  path: z.string().max(MAX_WORKFLOW_FINDING_PATH_LENGTH).optional(),
  operation: operation.optional(),
  currentRevision: count.optional(),
  currentActionId: id.nullable().optional(),
});
const counters = { total: count, returned: count, omitted: count };
const findingSummary = z.strictObject({
  ...counters,
  catalogVersion: version,
  omittedBySeverity: z.strictObject({
    info: count,
    warning: count,
    error: count,
  }),
  omittedByCode: z.partialRecord(z.enum(WORKFLOW_FINDING_CODES), count),
  omittedRequiresUserDecision: count,
  truncated: z.boolean(),
  encodedBytes: count,
  maxEncodedBytes: z.literal(MAX_WORKFLOW_FINDINGS_ENCODED_BYTES),
});
const producer = {
  runId: id,
  nodeId: id,
  attemptId: id,
  cycleId: id.nullable(),
  revision: count,
  actionId: id,
};
const receipt = z.strictObject({
  artifactId: id,
  root: z.strictObject({ name: id, path: text }).optional(),
  path: text,
  size: count,
  sha256: hash,
  mtimeMs: z.number(),
  producer: z.strictObject(producer),
});
const artifact = {
  artifactId: id,
  paths: strings,
  requireCurrentAttempt: z.boolean(),
};
const startRequirements = z.strictObject({
  externalRoots: z
    .array(
      z.strictObject({
        name: id,
        description: z.string(),
        artifacts: z.array(z.strictObject({ ...artifact, nodeId: id })),
      }),
    )
    .max(32),
  entryPoints: z
    .array(z.strictObject({ id, minSources: count, maxSources: count }))
    .optional(),
});
const scopeItem = z.strictObject({
  id,
  required: z.boolean(),
  versionId: id,
  contentHash: hash,
  producer: z.strictObject(producer),
});
const scope = z.strictObject({
  artifacts: z.array(scopeItem),
  evidence: z.array(scopeItem),
});
const inputs = z.strictObject({
  type: z.literal("object"),
  fields: z.array(
    z.strictObject({
      id,
      type: z.enum(["string", "number", "boolean"]),
      required: z.boolean().optional(),
      values: z.array(scalar).optional(),
      enum: z.array(scalar).optional(),
    }),
  ),
});
const reviewer = z.strictObject({
  authorities: strings.optional(),
  subjects: strings.optional(),
});
const rationale = z.strictObject({ required: z.boolean().optional() });
const pendingAction = z.strictObject({
  id,
  stepId: id.nullable(),
  type: z.enum([
    "invoke_skill",
    "call_tool",
    "handoff",
    "ask_user",
    "checkpoint",
  ]),
  attemptId: id.optional(),
  cycleId: id.nullable().optional(),
  visitOrdinal: count.optional(),
  retryOrdinal: count.optional(),
  ref: z.string().optional(),
  prompt: z.string().optional(),
  question: z.string().optional(),
  options: strings.optional(),
  decisionId: id.optional(),
  choices: z
    .array(
      z.strictObject({
        id,
        label: z.string(),
        requiredInputs: inputs.optional(),
      }),
    )
    .optional(),
  requiredInputs: inputs.optional(),
  reviewer: reviewer.optional(),
  rationale: rationale.optional(),
  scope: scope.optional(),
  repair: fields.optional(),
  finalization: fields.optional(),
});
const completion = z.strictObject({
  nodeId: id,
  outputSchemas: z.array(
    z.strictObject({
      id,
      description: z.string(),
      optional: z.boolean().optional(),
      externalRoots: z
        .record(id, z.strictObject({ description: z.string() }))
        .optional(),
      artifacts: z.array(
        z.strictObject({
          id,
          kind: z.enum(["file", "directory", "state", "report"]),
          required: z.boolean(),
          paths: strings,
          validations: strings,
          lifetime: z.enum(["attempt", "cycle", "run"]).optional(),
          verification: z.enum(["content", "receipt"]).optional(),
          root: id.optional(),
          requireCurrentAttempt: z.boolean().optional(),
        }),
      ),
      evidence: z.array(z.strictObject({ id, required: z.boolean() })),
    }),
  ),
  requiredSkillCalls: strings,
  enforcedAugmentations: strings,
  guardrails: strings,
});
const decisionReceipt = z.strictObject({
  ...producer,
  ...hashes,
  resultingRevision: count,
  decisionId: id,
  choiceId: id,
  reviewer: z.strictObject({ subject: id, authorities: strings }),
  inputs: z.record(z.string(), scalar),
  rationale: z.string().optional(),
  evidenceReferences: strings.optional(),
  scope: scope.optional(),
  timestamp,
  verificationReceiptIds: strings.optional(),
  upstreamReturn: z
    .strictObject({
      destination: id,
      remaining: count,
      supersededAttempts: strings,
      spent: z.record(id, count).optional(),
    })
    .optional(),
});
const verification = z.strictObject({
  ...producer,
  ...hashes,
  execution,
  schemaVersion: version,
  kind: z.literal("workflow-verification-receipt-reference"),
  receiptId: id,
  receiptHash: hash,
  receiptKind: z.enum([
    "automated-check",
    "static-inspection",
    "manual-evidence",
  ]),
  status: z.enum(["passed", "failed", "skipped", "blocked"]),
  requirementId: id,
  role: id,
  scopeHash: hash,
  contentSnapshotHash: hash.nullable(),
  candidateArtifacts: z.array(
    z.strictObject({
      artifactId: id,
      versionId: id,
      contentHash: hash,
      producer: z.strictObject(producer),
    }),
  ),
  verifierSubject: z.string(),
  provider: z.string(),
  issuedAt: timestamp,
  evidenceHash: hash,
  truncated: z.boolean(),
});
const status = z.enum(["succeeded", "failed"]);
const summary = z.string().max(bounds.maxOutcomeSummaryLength);
const visit = z.strictObject({
  attemptId: id,
  stepId: id,
  cycleId: id.nullable(),
  visitOrdinal: count,
  outcomes: list(
    z.strictObject({
      actionId: id,
      status,
      summary,
      retryOrdinal: count,
      routing: map.optional(),
      evidence: fields.optional(),
      artifactVersions: map.optional(),
      verificationReceiptIds: strings.optional(),
      repairDecision: z
        .strictObject({
          decisionId: id,
          signatureHash: hash,
          choiceId: id,
          outcome: z.enum(["retry", "stop", "contract-change"]),
        })
        .optional(),
    }),
  ),
});
const observation = {
  runId: id,
  revision: count,
  currentNode: id.nullable(),
  cycleId: id.nullable(),
  attemptId: id.nullable(),
  visitOrdinal: count.nullable(),
  retryOrdinal: count.nullable(),
  pendingAction: pendingAction.nullable(),
  receiptOutputs: list(
    z.strictObject({
      ...artifact,
      root: z.strictObject({ name: id.nullable(), path: text }),
    }),
  ),
  execution,
  decisionReceipts: list(decisionReceipt),
  verificationReceipts: list(verification),
  cycles: list(z.strictObject({ id, key: id, instanceOrdinal: count })),
  visits: list(visit),
  artifactVersions: list(
    z.strictObject({
      id,
      artifactId: id,
      schemaId: id,
      lifetime: z.enum(["attempt", "cycle", "run"]),
      scopeId: id,
      contentHash: hash,
      path: text,
      producer: z.strictObject(producer),
      timestamp,
      receipt: receipt.optional(),
    }),
  ),
  artifactSelections: list(
    z.strictObject({ ...producer, artifactId: id, versionId: id, timestamp }),
  ),
  contentSnapshots: list(
    z.strictObject({
      schemaVersion: version,
      kind: z.literal("workflow-content-snapshot-reference"),
      hash,
      path: text,
      provider: z.enum(["git", "physical-tree"]),
      complete: z.boolean(),
    }),
  ),
  currentArtifactVersions: map,
  blockers: list(z.string()),
  findings: z.array(finding).max(MAX_WORKFLOW_FINDINGS),
  findingSummary,
  requiresUserDecision: z.boolean(),
  snapshotCompacted: z.boolean().optional(),
  repair: fields.optional(),
  finalization: fields.optional(),
};
const preview = z.strictObject({
  schemaVersion: version,
  kind: z.literal("workflow-finalization-preview"),
  runId: id,
  revision: count,
  actionId: id.nullable(),
  transactionId: id,
  roots: z.array(fields),
  execution,
  contentSnapshotHash: hash.nullable(),
  verificationReceiptIds: strings,
  operations: z.array(fields),
  confirmation: fields,
  requiresConfirmation: z.boolean(),
  planHash: hash,
});
const continuation = z.strictObject({
  ...observation,
  disposition: z.enum(["continue", "await-user", "blocked", "done"]),
  completion: completion.nullable(),
  phaseEntry: z
    .strictObject({ entryPointId: id, previewHash: hash, count })
    .optional(),
  finalizationPreview: preview.optional(),
  finalizationPreviewRef: z
    .strictObject({ planHash: hash, operationCount: count })
    .optional(),
  finalizationPending: z
    .strictObject({ transactionId: id, status: id, planHash: hash })
    .optional(),
});
const projection = z.strictObject({
  ...observation,
  completion: continuation.shape.completion.optional(),
  phaseEntry: continuation.shape.phaseEntry,
  finalizationPending: continuation.shape.finalizationPending,
  schemaVersion: version,
  workflow: id,
  statePath: text,
  status: z.enum(["running", "waiting", "blocked", "completed"]),
  completedNodes: list(id),
  evidence: z.record(z.string(), fields),
  artifactReceipts: list(receipt),
  history: list(
    z.strictObject({
      event: z.literal("outcome-recorded"),
      node: id,
      status,
      at: timestamp,
    }),
  ),
  historySummary: z.strictObject(counters).optional(),
});
const event = z.strictObject({
  runId: id,
  sequence: count.min(1),
  timestamp,
  type: z.enum([
    "run_started",
    "action_proposed",
    "action_completed",
    "eval_completed",
    "checkpoint",
    "state_migrated",
    "state_transitioned",
    "command_check_recorded",
    "recovery_reconciled",
  ]),
  data: fields,
});
const trajectory = z.strictObject({
  runId: id,
  afterSequence: count,
  lastSequence: count,
  events: z.array(event).max(bounds.maxPageEvents),
});
const report = z.strictObject({
  projection,
  continuation,
  events: z.array(event),
  lastSequence: count,
  finalizationPreview: preview.optional(),
});
const envelope = z.strictObject({
  kind: z.literal("badger-runtime-report"),
  contractVersion: z.literal(WORKFLOW_RUNTIME_CONTRACT_VERSION),
  capabilities: z
    .array(z.enum(WORKFLOW_RUNTIME_CAPABILITIES))
    .min(3)
    .max(WORKFLOW_RUNTIME_CAPABILITIES.length),
  report,
});
const requests = z
  .array(z.strictObject({ requestId: wireId, noticeId: wireId.nullable() }))
  .max(bounds.maxRecoveryRequests);
const recovery = z.strictObject({
  required: z.literal(true),
  requestId: wireId,
  recoveries: requests.optional(),
  revision: count.optional(),
});
const queue = z.strictObject({
  required: z.boolean(),
  requests,
  noticeId: wireId.optional(),
  noticeHash: hash.optional(),
});
export const workflowMachineSubmissionSchema = z.strictObject({
  kind: z.literal("machine").optional(),
  actionId: wireId,
  status,
  summary,
  runId: wireId.optional(),
  revision: count.optional(),
  nodeId: z.string().max(200).nullable().optional(),
  cycleId: z.string().max(200).nullable().optional(),
  attemptId: wireId.optional(),
  execution: execution.optional(),
  artifacts: map.optional(),
  state: map.optional(),
  evidence: fields.optional(),
  routing: map.optional(),
  artifactVersions: map.optional(),
  verification: z.unknown().optional(),
  verificationReceipts: z.unknown().optional(),
  verificationReceiptIds: z.array(wireId).optional(),
  receiptIds: z.array(wireId).optional(),
});

export const workflowRuntimeSchemas = Object.freeze({
  startRequirements,
  execution,
  pendingAction,
  finding,
  findingSummary,
  projection,
  continuation,
  event,
  trajectory,
  report,
  envelope,
  recovery,
  requests,
  queue,
  machineSubmission: workflowMachineSubmissionSchema,
});

export function workflowRuntimeJsonSchema(
  name: keyof typeof workflowRuntimeSchemas,
) {
  return z.toJSONSchema(workflowRuntimeSchemas[name], {
    target: "draft-07",
    reused: "ref",
  });
}

export class WorkflowRuntimeReportConflict extends Error {}

export function assertWorkflowRuntimeObservation(
  projection: WorkflowRunReport["projection"],
  continuation: WorkflowRunReport["continuation"],
  expected: {
    runId?: string;
    execution?: WorkflowExecutionIdentity;
    minimumRevision?: number;
  } = {},
) {
  const violation = workflowRunSnapshotBoundViolation(projection, continuation);
  if (violation) throw new Error(violation);
  for (const key of [
    "runId",
    "revision",
    "currentNode",
    "cycleId",
    "attemptId",
    "visitOrdinal",
    "retryOrdinal",
    "pendingAction",
    "execution",
    "findings",
    "findingSummary",
    "requiresUserDecision",
  ] as const)
    if (canonicalJson(projection[key]) !== canonicalJson(continuation[key]))
      throw new WorkflowRuntimeReportConflict(`Run report ${key} mismatch`);
  const { runId, revision, execution } = continuation;
  if (
    (expected.runId !== undefined && expected.runId !== runId) ||
    (expected.minimumRevision !== undefined &&
      expected.minimumRevision > revision) ||
    (expected.execution &&
      canonicalJson(expected.execution) !== canonicalJson(execution))
  )
    throw new WorkflowRuntimeReportConflict(
      "Stale Run report or mismatched identity",
    );
}

export function assertWorkflowRuntimeEvents(
  events: WorkflowRunReport["events"],
  runId: string,
  after: number,
  last: number,
  execution?: WorkflowExecutionIdentity,
) {
  for (const [index, event] of events.entries()) {
    if (
      new TextEncoder().encode(JSON.stringify(event)).byteLength >
      bounds.maxEventBytes
    )
      throw new Error("WorkflowRuntime event exceeds byte limit");
    if (
      event.runId !== runId ||
      event.sequence !== after + index + 1 ||
      event.sequence > last
    )
      throw new Error("Run trajectory sequence or identity mismatch");
    const identity = event.data.runtimeIdentity;
    if (identity !== undefined) {
      if (!execution) workflowRuntimeSchemas.execution.parse(identity);
      if (execution && canonicalJson(identity) !== canonicalJson(execution))
        throw new Error("Run event execution mismatch");
    } else if (event.type === "run_started" && execution?.runtimeBuildId)
      throw new Error("Missing Run start execution");
  }
}
