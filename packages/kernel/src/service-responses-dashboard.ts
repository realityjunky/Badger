import { z } from "zod";
import type {
  AuthoringPlan,
  AuthoringReviewResult,
} from "./authoring/types.js";
import type {
  WorkingDossierContent,
  WorkingDossierView,
} from "./factory/working-dossier.js";
import type { MapAnnotation, WorkflowMapSeed } from "./factory/workflow-map.js";
import type { ProvenanceIndex } from "./provenance.js";
import type { PackageSnapshot } from "./publish/package-snapshot.js";
import type {
  CompositeReadiness,
  GeneratedPackageFile,
} from "./types/authoring.js";
import type { EvalReport } from "./types/eval.js";
import type { WorkflowFinalizationPreview } from "./types/finalization.js";
import type { WorkflowInput } from "./types/workflow.js";
import type { WorkflowRuntimePin } from "./workflow-runtime/compatibility.js";
import type {
  HumanDecision,
  HumanDecisionPreview,
  RunDecisionPreview,
} from "./workflow-runtime/human-decision.js";
import type { WorkflowRunEvent } from "./workflow-runtime/public.js";
import { workflowRuntimeSchemas } from "./workflow-runtime/schema.js";
import { parseWorkflowFinalizationPreview } from "./workflow-runtime/finalization/preview.js";
import type {
  WorkflowContinuation,
  WorkflowDecisionSubmission,
  WorkflowGateAnswer,
  WorkflowRunReport,
  WorkflowStateProjection,
} from "./workflow-runtime/types.js";

const text = z.string();
const identity = text.min(1).max(512);
const count = z.number().int().nonnegative();
const flag = z.boolean();
const strings = z.array(text);
const record = z.record(z.string(), z.unknown());
const digest = text.regex(/^[a-f0-9]{64}$/u);
const timestamp = text.min(1);
const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);
const parsed = (schema: z.ZodType, value: unknown) =>
  schema.safeParse(value).success;

type RunExecution = WorkflowRunReport["projection"]["execution"];
type RunPendingAction = NonNullable<WorkflowContinuation["pendingAction"]>;
type RunProjection = WorkflowStateProjection;
type RunContinuation = WorkflowContinuation;

const runExecutionSchema = z.custom<RunExecution>(
  (value) => parsed(workflowRuntimeSchemas.execution, value),
  { error: "Invalid Run execution" },
);
const runPendingActionSchema = z.custom<RunPendingAction>(
  (value) => parsed(workflowRuntimeSchemas.pendingAction, value),
  { error: "Invalid Run pending action" },
);
const runProjectionSchema = z.custom<RunProjection>(
  (value) => parsed(workflowRuntimeSchemas.projection, value),
  { error: "Invalid Run projection" },
);
const runContinuationSchema = z.custom<RunContinuation>(
  (value) => parsed(workflowRuntimeSchemas.continuation, value),
  { error: "Invalid Run continuation" },
);
const runEventSchema = z.custom<WorkflowRunEvent>(
  (value) => parsed(workflowRuntimeSchemas.event, value),
  { error: "Invalid Run event" },
);
const runFinalizationPreviewSchema = z.custom<WorkflowFinalizationPreview>(
  (value) => {
    try {
      parseWorkflowFinalizationPreview(value);
      return true;
    } catch {
      return false;
    }
  },
  { error: "Invalid Workflow finalization preview" },
);

export const runtimeContractSchema = z.object({
  contractVersion: z.number().int(),
  runtimeBuildId: text.optional(),
  capabilities: z.array(text).readonly(),
});

export const workflowGateAnswerSchema = z.object({
  choiceId: identity,
  inputs: z.record(z.string(), z.union([text, z.number(), flag])).optional(),
  rationale: text.optional(),
});

export const workflowDecisionSubmissionSchema =
  z.custom<WorkflowDecisionSubmission>(
    (value) =>
      isRecord(value) &&
      value.kind === "decision" &&
      typeof value.actionId === "string" &&
      typeof value.choiceId === "string" &&
      typeof value.revision === "number" &&
      (value.nodeId === null || typeof value.nodeId === "string") &&
      (value.cycleId === null || typeof value.cycleId === "string") &&
      (value.attemptId === null || typeof value.attemptId === "string") &&
      isRecord(value.reviewer) &&
      typeof value.reviewer.subject === "string" &&
      Array.isArray(value.reviewer.authorities),
    { error: "Invalid workflow decision submission" },
  );

const humanDecisionTargetSchema = z.union([
  z.object({
    kind: z.literal("run"),
    runId: identity,
    revision: count,
    actionId: identity,
    nodeId: text.nullable(),
    cycleId: text.nullable(),
    attemptId: text.nullable(),
    execution: runExecutionSchema,
  }),
  z.object({
    kind: z.literal("workflow"),
    workflowVersionId: identity,
    revision: count,
    gate: identity,
  }),
]);

const humanDecisionPreviewObject = z.object({
  schemaRevision: z.literal(1),
  decisionId: identity,
  target: humanDecisionTargetSchema,
  bindingHash: digest,
  policyRevision: text,
  requiredAuthorities: z.array(text).readonly(),
  reviewer: z.object({
    subject: text,
    authorities: z.array(text).readonly(),
  }),
  answer: workflowGateAnswerSchema,
  evidence: z.record(z.string(), text),
  expiresAt: timestamp,
  confirmationHash: digest,
});

export const humanDecisionPreviewSchema: z.ZodType<HumanDecisionPreview> =
  humanDecisionPreviewObject;

export const humanDecisionSchema: z.ZodType<HumanDecision> =
  humanDecisionPreviewObject.extend({
    attestation: z.object({
      actorId: identity,
      requestId: text,
      auditRequestId: text,
      acceptedAt: timestamp,
      targetId: identity,
      hash: digest,
    }),
  });

export const runDecisionPreviewSchema: z.ZodType<RunDecisionPreview> = z.object(
  {
    gateId: identity,
    bindingHash: digest,
    submission: workflowDecisionSubmissionSchema,
    confirmationHash: digest,
    decision: humanDecisionPreviewSchema,
  },
);

export const provenanceIndexSchema = z.custom<ProvenanceIndex>(
  (value) =>
    isRecord(value) &&
    value.schemaRevision === 1 &&
    typeof value.truncated === "boolean" &&
    Array.isArray(value.records) &&
    value.records.every(
      (entry) =>
        isRecord(entry) &&
        typeof entry.id === "string" &&
        typeof entry.kind === "string" &&
        typeof entry.freshness === "string" &&
        ["current", "stale", "unknown"].includes(entry.freshness) &&
        Array.isArray(entry.parents) &&
        Array.isArray(entry.affected),
    ),
  { error: "Invalid provenance index" },
);

export const runIntegrityFindingSchema = z.object({
  code: z.enum([
    "unattested-decision",
    "event-sequence-gap",
    "package-hash-mismatch",
  ]),
  message: text,
  evidence: record,
  detectedAt: timestamp,
});

export const runRecoverySchema = z.object({
  requestId: identity,
  noticeId: text.nullable().optional(),
  outcome: z.enum(["settled", "blocked"]),
  revision: count,
  lastSequence: count,
  reportedAt: timestamp,
});

export const runSchema = z.object({
  provenance: provenanceIndexSchema.optional(),
  runtimeContract: runtimeContractSchema.optional(),
  id: identity,
  workflowId: identity,
  publicationId: identity,
  packageHash: digest,
  personId: identity,
  personName: text,
  localRunId: identity,
  hostLabel: text,
  agentHost: text,
  testRun: flag,
  createdAt: timestamp,
  updatedAt: timestamp,
  lastSequence: count,
  execution: runExecutionSchema.optional(),
  projection: runProjectionSchema.nullable(),
  continuation: runContinuationSchema.nullable(),
  needsRecovery: flag,
  integrityFindings: z.array(runIntegrityFindingSchema),
  recovery: runRecoverySchema.nullable(),
  events: z.array(runEventSchema).optional(),
  eventsTruncated: flag.optional(),
});

const runGateAnswerItemSchema = z.object({
  actorId: identity,
  decision: humanDecisionSchema.optional(),
  answeredAt: timestamp,
  submission: workflowDecisionSubmissionSchema,
});

export const runGateSchema = z.object({
  id: identity,
  state: z.enum(["open", "answered", "superseded"]),
  revision: count,
  pendingAction: runPendingActionSchema,
  finalizationPreview: runFinalizationPreviewSchema.nullable(),
  canAnswer: flag,
  answer: runGateAnswerItemSchema.nullable(),
});

export const runViewSchema = z.object({ run: runSchema });
export const runListSchema = z.object({ runs: z.array(runSchema) });
export const runAccessSchema = z.object({
  run: runSchema,
  proofHash: digest.optional(),
});
export const runFlowSchema = z.object({
  nodes: z.array(z.object({ id: identity, label: text })),
  edges: z.array(z.object({ from: identity, to: identity, label: text })),
});
export const runEventsSchema = z.object({
  lastSequence: count,
  snapshotRejected: text.optional(),
});
export const runGatesSchema = z.object({
  gates: z.array(runGateSchema).max(100),
});
export const runPreviewSchema = z.object({
  preview: runDecisionPreviewSchema,
});
export const runAnswerSchema = z.object({
  answer: runGateAnswerItemSchema,
});

export const runAccessGrantSchema = z.object({
  personId: identity,
  agentHost: text,
  runtimeContract: runtimeContractSchema,
});

export const stageIdSchema = z.enum([
  "sources",
  "source-study",
  "questionnaire",
  "dossier",
  "plan-proposal",
  "package",
  "evaluation",
  "review-publication",
]);
export const stageStateSchema = z.enum([
  "active",
  "todo",
  "done",
  "blocked",
  "invalidated",
]);
export const workflowStageSchema = z.object({
  id: stageIdSchema,
  state: stageStateSchema,
});

export const workflowJobSchema = z.object({
  id: identity,
  kind: z.enum(["source-check", "init", "generate", "evaluate"]),
  workflowVersionId: identity,
  requesterId: identity,
  status: z.enum(["queued", "running", "succeeded", "failed", "cancelled"]),
  requestedAt: timestamp,
  startedAt: timestamp.nullable(),
  finishedAt: timestamp.nullable(),
  leaseUntil: timestamp.nullable(),
  workerId: text.nullable(),
  pinsHash: text,
  outcome: z
    .object({
      status: z.enum([
        "queued",
        "running",
        "passed",
        "blocked",
        "failed",
        "initialized",
        "generated",
        "evaluated",
      ]),
      blockers: strings,
      stateHash: text.optional(),
    })
    .nullable(),
  error: text.nullable(),
  revision: count,
});
export const workflowJobProgressSchema = workflowJobSchema.extend({
  progress: z.object({ phase: text }).nullable(),
});

export const evalReportSchema = z.custom<EvalReport>(
  (value) =>
    isRecord(value) &&
    value.schemaVersion === 1 &&
    typeof value.hash === "string" &&
    typeof value.passed === "boolean" &&
    Array.isArray(value.checks) &&
    value.checks.every(
      (check) =>
        isRecord(check) &&
        typeof check.id === "string" &&
        typeof check.passed === "boolean" &&
        typeof check.detail === "string",
    ),
  { error: "Invalid evaluation report" },
);

export const evaluationReportSchema = z.object({
  id: identity,
  jobId: identity,
  packageId: identity,
  packageHash: digest,
  starterId: identity,
  starterName: text,
  startedAt: timestamp,
  finishedAt: timestamp,
  durationMilliseconds: count,
  report: evalReportSchema,
});

export const authoringReviewResultSchema = z.custom<AuthoringReviewResult>(
  (value) =>
    isRecord(value) &&
    value.schemaVersion === 1 &&
    typeof value.mode === "string" &&
    typeof value.decision === "string" &&
    ["approved", "rejected", "needs_context"].includes(value.decision) &&
    typeof value.passed === "boolean" &&
    typeof value.summary === "string" &&
    typeof value.voters === "number" &&
    Array.isArray(value.findings) &&
    Array.isArray(value.blockingFindings) &&
    Array.isArray(value.warnings) &&
    typeof value.reviewHash === "string",
  { error: "Invalid authoring review result" },
);

export const readinessSectionSchema = z.object({
  state: z.enum(["blocked", "ready"]),
  blockers: strings,
  warnings: strings,
  evidence: z.record(z.string(), text),
  hashes: z.record(z.string(), text.nullable()),
  review: authoringReviewResultSchema.optional(),
});

export const compositeReadinessSchema: z.ZodType<CompositeReadiness> =
  readinessSectionSchema.extend({
    state: z.enum(["blocked", "reviewable", "publishable"]),
    authoring: readinessSectionSchema,
    runtime: readinessSectionSchema,
    publication: readinessSectionSchema,
  });

export const evaluationsViewSchema = z.object({
  openFindings: z.array(z.object({ id: identity, problem: text })).optional(),
  canEvaluate: flag,
  currentPackageHash: digest.nullable(),
  passingReportId: text.nullable(),
  readiness: compositeReadinessSchema.nullable(),
  reports: z.array(evaluationReportSchema),
  jobs: z.array(workflowJobProgressSchema),
});

export const generatedPackageFileSchema: z.ZodType<GeneratedPackageFile> =
  z.object({
    path: text.min(1).max(4096),
    bytes: count,
    sha256: digest,
    owner: z.enum(["auto", "source", "authored"]),
  });

export const authoringPlanSchema = z.custom<AuthoringPlan>(
  (value) =>
    isRecord(value) &&
    value.schemaVersion === 1 &&
    value.kind === "authoring-plan" &&
    typeof value.name === "string" &&
    typeof value.planHash === "string" &&
    typeof value.protocolHash === "string" &&
    typeof value.workflowProtocolHash === "string" &&
    typeof value.sourceEvidenceHash === "string" &&
    typeof value.authoringPlanHash === "string" &&
    isRecord(value.dag) &&
    Array.isArray(value.lanes) &&
    isRecord(value.verify) &&
    isRecord(value.merge) &&
    Array.isArray(value.sourceEvidence),
  { error: "Invalid authoring plan" },
);

const packageRecordSchema = z.object({
  id: identity,
  generationJobId: identity,
  status: z.enum(["current", "invalidated"]),
  invalidationReason: text.nullable(),
  planVersionHash: digest,
  proposalHash: digest,
  scaffoldHash: digest,
  assembledHash: digest.nullable(),
  stateHash: digest,
  files: z.array(generatedPackageFileSchema),
  authoringPlan: authoringPlanSchema,
  generatedAt: timestamp,
});

export const packageViewSchema = z.object({
  canGenerate: flag,
  currentStateHash: digest.nullable(),
  package: packageRecordSchema.nullable(),
  jobs: z.array(workflowJobSchema),
});

export const runtimePinSchema: z.ZodType<WorkflowRuntimePin> = z.strictObject({
  runtimeBuildId: identity,
  runtimeContractVersion: z.literal(1),
  protocolSchemaVersion: z.union([z.literal(1), z.literal(2)]),
  packageSchemaVersion: z.literal(1),
  compatibilityPolicy: z.literal("pinned-v1"),
});

export const publishedPackageSchema = z.object({
  id: identity,
  workflowVersionId: identity,
  versionNumber: z.number().int().positive(),
  semanticVersion: text.nullable().optional(),
  versionName: text,
  reviewId: identity,
  packageId: identity,
  packageHash: digest,
  publisherId: identity,
  publisherName: text,
  publishedAt: timestamp,
  fileCount: count,
});

export const publishedPackagesSchema = z.object({
  publications: z.array(publishedPackageSchema),
});

export const publicationTrialSchema = z.object({
  id: identity,
  workflowId: identity,
  publicationId: identity,
  packageHash: digest,
  reportHash: digest,
  host: text.min(1).max(200),
  passed: flag,
  submittedById: identity,
  submittedByName: text,
  submittedAt: timestamp,
  acceptedById: identity.nullable(),
  acceptedByName: text.nullable(),
  acceptedAt: timestamp.nullable(),
});

export const publicationTrialsSchema = z.object({
  trials: z.array(publicationTrialSchema),
});

export const publicationTrialResultSchema = z.object({
  trial: publicationTrialSchema,
});

export const packageSnapshotSchema: z.ZodType<PackageSnapshot> = z.object({
  packageHash: digest,
  inventory: z.array(generatedPackageFileSchema).min(1),
  files: z
    .array(
      z.object({
        path: text.min(1).max(4096),
        content: text,
      }),
    )
    .min(1),
});

export const publishedPackageReadSchema = z
  .object({
    publication: publishedPackageSchema.extend({
      runtimeCompatibility: runtimePinSchema.nullable().optional(),
    }),
    snapshot: packageSnapshotSchema,
  })
  .refine(({ publication, snapshot }) => {
    if (
      publication.packageHash !== snapshot.packageHash ||
      snapshot.inventory.length !== publication.fileCount ||
      snapshot.files.length !== publication.fileCount
    )
      return false;
    const paths = new Set(snapshot.inventory.map((file) => file.path));
    return (
      paths.size === snapshot.inventory.length &&
      snapshot.files.every((file) => paths.delete(file.path))
    );
  });

export const reviewViewSchema = z.object({
  provenance: provenanceIndexSchema.optional(),
  behavior: z
    .object({
      planVersion: text,
      planHash: text,
      mapRevision: count,
      baseline: text.nullable(),
      changes: strings,
      workflow: z.custom<WorkflowInput>(
        (value) =>
          isRecord(value) &&
          value.kind === "workflow-kernel" &&
          typeof value.name === "string" &&
          typeof value.goal === "string" &&
          Array.isArray(value.customNodes),
        { error: "Invalid workflow input" },
      ),
    })
    .optional(),
  currentPackageHash: digest.nullable(),
  passingReportId: text.nullable(),
  approvalId: text.nullable(),
  readiness: compositeReadinessSchema.nullable(),
  canPublish: flag,
  reviews: z.array(
    z.object({
      id: identity,
      packageHash: digest,
      reviewerName: text,
      approvedAt: timestamp,
      overrideReason: text.nullable(),
      invalidatedAt: timestamp.nullable(),
      invalidationReason: text.nullable(),
    }),
  ),
  publications: z.array(publishedPackageSchema),
});

export const gatePreviewSchema = z.object({
  decision: humanDecisionPreviewSchema.optional(),
  runtimeCompatibility: runtimePinSchema.nullable().optional(),
  gate: identity,
  workflowVersionId: identity,
  boundHashes: z.record(z.string(), text),
  records: z.array(
    z.object({ type: text, id: identity, label: text, hash: text }),
  ),
  effects: z.array(workflowStageSchema),
  confirmationHash: digest,
});

export const gateConfirmationSchema = z.object({
  decision: humanDecisionSchema.optional(),
  id: identity,
  actorId: identity,
  confirmedAt: timestamp,
  confirmationHash: digest,
  boundHashes: z.record(z.string(), text),
  invalidatedAt: timestamp.nullable(),
  invalidationReason: text.nullable().optional(),
  supersededBy: text.nullable().optional(),
});

export const signOffPreviewSchema = z.object({ preview: gatePreviewSchema });
export const signOffSchema = z.object({ confirmation: gateConfirmationSchema });
export const jobResultSchema = z.object({ job: workflowJobSchema });

const jsonValue = z.json();

export const draftingJobSchema = z.object({
  id: identity,
  workflowVersionId: identity,
  kind: z.enum([
    "implement-finding",
    "verify-finding",
    "draft-dispositions",
    "authoring-lane",
    "review-vote",
    "draft-questions",
    "draft-follow-ups",
    "draft-plan",
    "source-study",
    "restate-answer",
    "translate-question",
    "import-open-questions",
  ]),
  findingWork: z.object({ findingIds: strings, subjectHash: text }).optional(),
  feedback: jsonValue.optional(),
  packageId: text.nullable(),
  laneId: text.nullable(),
  authoringTarget: jsonValue.optional(),
  prefixReuse: jsonValue.optional(),
  combinedPackage: flag.optional(),
  staged: flag.optional(),
  roundId: text.nullable(),
  skillId: text.nullable(),
  skillHash: text.nullable(),
  questionId: text.nullable(),
  locale: text.nullable(),
  outputLocale: text.nullable(),
  parentQuestionId: text.nullable(),
  requesterId: identity,
  contextHash: text,
  reconciliationHeadId: text.optional(),
  planRepair: jsonValue.optional(),
  currentResultHash: text.nullable(),
  currentResultPath: z.enum(["review.result", "result"]).nullable(),
  promptTemplate: z
    .object({ id: identity, revision: count, hash: text })
    .nullable(),
  outputSchema: record,
  revision: count,
  status: z.enum([
    "queued",
    "claimed",
    "submitted",
    "accepted",
    "rejected",
    "cancelled",
  ]),
  lease: z
    .object({
      kind: z.enum(["agent", "dashboard"]),
      claimHash: digest,
      personId: identity,
      agentHost: text.nullable(),
      until: timestamp,
    })
    .nullable(),
  result: jsonValue,
  resultHash: text.nullable(),
  review: z
    .object({
      result: jsonValue,
      resultHash: text.nullable(),
      personId: identity,
      revision: count,
      updatedAt: timestamp,
    })
    .nullable(),
  decision: jsonValue,
  authoringFollowUp: jsonValue.optional(),
  createdAt: timestamp,
});

export const draftingJobsSchema = z.object({
  jobs: z.array(draftingJobSchema),
});

const dossierEvidenceSchema = z.object({
  skillId: identity,
  hash: text,
  path: text,
  fileHash: text,
  startLine: count,
  endLine: count,
});
const dossierEvidenceChangeSchema = z.object({
  skillId: identity,
  path: text,
  fromVersionHash: text,
  toVersionHash: text.nullable(),
  beforeHash: text.nullable(),
  afterHash: text.nullable(),
  status: z.enum(["changed", "removed", "unpinned"]),
});
const reviewedDossierAnswerSchema = z.object({
  questionId: identity,
  resolutionRevision: count,
  personId: identity,
  revision: count,
});
const dossierPinSchema = z.object({
  skillId: identity,
  name: text,
  hash: text,
});
const mapAnnotationSchema: z.ZodType<MapAnnotation> = z.object({
  kind: z.enum(["artifact", "hook", "pause", "approval", "guardrail"]),
  title: text,
  details: strings,
  fields: strings,
});
const questionnaireTopicSchema = z.enum([
  "scope",
  "inputs",
  "prerequisites",
  "bindings",
  "interfaces",
  "requiredSkillCalls",
  "augmentations",
  "outputSchemas",
  "completionEvidence",
  "decisions",
  "guardrails",
  "routes",
  "boundedCycles",
  "capabilities",
  "finalization",
  "executableDisclosures",
  "recoveryPolicy",
]);

const dossierFieldValueSchema = z.object({
  chatAnswerId: text.optional(),
  state: z.enum([
    "source",
    "proposed",
    "decision",
    "missing",
    "conflict",
    "not-applicable",
  ]),
  value: text.optional(),
  reason: text.optional(),
  evidence: z.array(dossierEvidenceSchema).optional(),
  answers: z.array(reviewedDossierAnswerSchema).optional(),
});
const dossierOccurrenceSchema = z.object({
  label: text,
  skillId: identity,
  hash: text,
  order: z.number(),
  kind: z.enum(["node", "required-skill-call"]),
  parent: text.optional(),
});
const dossierInterfaceSchema = z.object({
  producer: text,
  consumer: text,
  status: z.enum(["documented", "proposed"]),
  producerEvidence: z.array(dossierEvidenceSchema),
  consumerEvidence: z.array(dossierEvidenceSchema),
});
const dossierRouteSchema = z.object({
  operatorReturn: flag.optional(),
  order: z.number().optional(),
  diagramOnly: flag.optional(),
  when: z.unknown().optional(),
  outcome: z.unknown().optional(),
  hooks: z.array(record).optional(),
  from: text,
  to: text,
  kind: z.enum(["next", "optional", "rework"]),
  condition: text.optional(),
  maxVisits: z.number().optional(),
});
const dossierFindingSchema = z.object({
  fields: strings,
  consequence: text,
  evidence: z.array(dossierEvidenceSchema),
});
const workingDossierContentSchema = z.custom<WorkingDossierContent>(
  (value) =>
    isRecord(value) &&
    isRecord(value.fields) &&
    Object.values(value.fields).every(
      (field) => dossierFieldValueSchema.safeParse(field).success,
    ) &&
    isRecord(value.nodes) &&
    Object.values(value.nodes).every(
      (node) => dossierOccurrenceSchema.safeParse(node).success,
    ) &&
    isRecord(value.interfaces) &&
    Object.values(value.interfaces).every(
      (entry) => dossierInterfaceSchema.safeParse(entry).success,
    ) &&
    (value.routes === undefined ||
      (isRecord(value.routes) &&
        Object.values(value.routes).every(
          (route) => dossierRouteSchema.safeParse(route).success,
        ))) &&
    isRecord(value.findings) &&
    Object.values(value.findings).every(
      (finding) => dossierFindingSchema.safeParse(finding).success,
    ),
  { error: "Invalid working dossier content" },
);

const workingDossierProjectionSchema = z.custom<
  WorkingDossierView["projection"]
>(
  (value) =>
    isRecord(value) &&
    Array.isArray(value.fields) &&
    value.fields.every(
      (field) =>
        isRecord(field) &&
        typeof field.id === "string" &&
        typeof field.key === "string" &&
        typeof field.label === "string" &&
        typeof field.topic === "string" &&
        typeof field.scope === "string" &&
        typeof field.owner === "string" &&
        typeof field.ownerLabel === "string" &&
        (field.content === null ||
          dossierFieldValueSchema.safeParse(field.content).success) &&
        (field.blocker === null || typeof field.blocker === "string") &&
        Array.isArray(field.evidenceChanges) &&
        field.evidenceChanges.every(
          (change) => dossierEvidenceChangeSchema.safeParse(change).success,
        ),
    ) &&
    Array.isArray(value.removedFields) &&
    value.removedFields.every((id) => typeof id === "string") &&
    Array.isArray(value.staleFindings) &&
    value.staleFindings.every((id) => typeof id === "string"),
  { error: "Invalid working dossier projection" },
);

const workflowMapSeedSchema = z.custom<WorkflowMapSeed>(
  (value) =>
    isRecord(value) &&
    (value.contract === undefined || isRecord(value.contract)) &&
    (value.nodes === undefined || isRecord(value.nodes)) &&
    (value.routes === undefined || isRecord(value.routes)) &&
    (value.fields === undefined || isRecord(value.fields)),
  { error: "Invalid workflow map seed" },
);

const dossierReadinessSchema = z.object({
  topic: questionnaireTopicSchema,
  blockers: z.array(z.object({ id: text, message: text })),
});

const dossierAnswerChoiceSchema = reviewedDossierAnswerSchema.extend({
  fields: strings,
  text,
  skill: z.object({ name: text, versionHash: text }).optional(),
});
const dossierRestatementChoiceSchema = z.object({
  id: identity,
  text,
  answers: z.array(reviewedDossierAnswerSchema),
});
const dossierChatAnswerSchema = z.object({
  id: identity,
  fieldId: text,
  text,
});
const dossierQuestionSchema = z.object({
  id: identity,
  text,
  state: text,
  fields: strings,
});

export const workingDossierViewSchema: z.ZodType<WorkingDossierView> = z.object(
  {
    revision: count,
    pinsHash: digest,
    pins: z.array(dossierPinSchema),
    content: workingDossierContentSchema,
    implementation: z
      .array(
        z.object({
          path: text,
          sha256: digest,
          bytes: count,
        }),
      )
      .optional(),
    approvedPlanSeed: z
      .object({
        hash: text,
        edit: workflowMapSeedSchema.optional(),
        problem: text.optional(),
      })
      .optional(),
    annotations: z.record(z.string(), z.array(mapAnnotationSchema)).optional(),
    available: flag,
    legacy: flag,
    editable: flag,
    prompt: text.nullable(),
    reviewUrl: text,
    savedRevision: count.optional(),
    readiness: z.array(dossierReadinessSchema),
    reviewedAnswers: z.array(dossierAnswerChoiceSchema),
    chatAnswers: z.array(dossierChatAnswerSchema).optional(),
    reviewedRestatements: z.array(dossierRestatementChoiceSchema),
    questions: z.array(dossierQuestionSchema),
    projection: workingDossierProjectionSchema,
  },
);

export const answerTypeSchema = z.union([
  z.object({ kind: z.enum(["free-text", "yes-no", "file"]) }),
  z.object({
    kind: z.enum(["single-choice", "multiple-choice"]),
    options: strings,
  }),
  z.object({ kind: z.literal("number"), unit: text }),
  z.object({ kind: z.literal("table"), columns: strings }),
]);

export const answerValueSchema = z.union([
  text,
  strings,
  flag,
  z.number(),
  z.array(strings),
  z.null(),
]);

export const answerAttachmentSchema = z.object({
  id: identity,
  name: text,
  mediaType: text,
  size: count,
  hash: text,
});

export const questionEvidenceSchema = z.object({
  skillId: identity,
  versionHash: text,
  path: text,
  startLine: count,
  endLine: count,
});

export const questionAssigneeSchema = z.union([
  z.object({ kind: z.literal("person"), personId: identity }),
  z.object({
    kind: z.literal("role"),
    role: z.enum(["Workflow owner", "Field expert", "Engineer"]),
  }),
]);

export const questionTargetSchema = z.object({
  kind: z.enum(["workflow", "node", "skill", "interface", "field"]),
  id: text,
});

export const questionContentSchema = z.object({
  answerType: answerTypeSchema.optional(),
  text,
  topic: text,
  targets: z.array(questionTargetSchema),
  rationale: text,
  evidence: z.array(questionEvidenceSchema),
  assignees: z.array(questionAssigneeSchema),
  priority: z.number(),
});

export const recordOriginSchema = z.object({
  workflowVersionId: identity,
  recordId: identity,
  revision: count,
});

export const evidenceChangeSchema = z.object({
  skillId: identity,
  path: text,
  fromVersionHash: text,
  toVersionHash: text.nullable(),
  beforeHash: text.nullable(),
  afterHash: text.nullable(),
  status: z.enum(["changed", "removed", "unpinned"]),
});

export const sourceEvidenceSchema = z.object({
  skillId: identity,
  hash: text,
  path: text,
  startLine: count,
  endLine: count,
  fileHash: text,
});

const questionRevisionSchema = questionContentSchema.extend({
  revision: count,
  actorId: identity,
  createdAt: timestamp,
});

const questionTranslationSchema = z.object({
  id: identity,
  questionRevision: count,
  locale: text,
  text,
  rationale: text,
});

export const questionSchema = questionContentSchema.extend({
  origin: recordOriginSchema.nullable().optional(),
  evidenceChanges: z.array(evidenceChangeSchema).optional(),
  id: identity,
  roundId: identity,
  revision: count,
  state: z.enum([
    "draft",
    "open",
    "answered",
    "confirmed",
    "followed-up",
    "deferred",
    "withdrawn",
    "needs-reconfirmation",
  ]),
  parentQuestionId: text.nullable(),
  resolutionRevision: count,
  resolvedAt: timestamp.nullable(),
  canAnswer: flag,
  revisions: z.array(questionRevisionSchema),
  translations: z.array(questionTranslationSchema).optional(),
  source: sourceEvidenceSchema
    .extend({ questionRevision: count, number: count })
    .nullable()
    .optional(),
});

export const roundSchema = z.object({
  id: identity,
  title: text,
  number: count,
  revision: count,
  state: z.enum(["draft", "published"]),
});

export const answerRevisionSchema = z.object({
  value: answerValueSchema,
  attachments: z.array(answerAttachmentSchema),
  revision: count,
  questionRevision: count,
  text,
  state: z.enum(["draft", "submitted"]),
  channel: z.enum(["web", "mcp"]),
  agentHost: text.nullable(),
  createdAt: timestamp,
});

export const answerSchema = answerRevisionSchema.extend({
  questionId: identity,
  personId: identity,
  personName: text,
  eligibleForResolution: flag,
  revisions: z.array(answerRevisionSchema),
});

export const commentRevisionSchema = z.object({
  revision: count,
  text,
  actorId: identity,
  createdAt: timestamp,
});

export const questionCommentSchema = commentRevisionSchema.extend({
  id: identity,
  questionId: identity,
  personId: identity,
  personName: text,
  revisions: z.array(commentRevisionSchema),
});

export const concernOutcomeSchema = z.enum([
  "question",
  "fact-source",
  "declined",
]);

export const concernSchema = z.object({
  id: identity,
  text,
  personId: identity,
  personName: text,
  createdAt: timestamp,
  revision: count,
  state: z.enum(["open", "question", "fact-source", "declined"]),
  resolution: z
    .object({
      outcome: concernOutcomeSchema,
      reason: text.nullable(),
      questionId: text.nullable(),
      actorId: identity,
      createdAt: timestamp,
    })
    .nullable(),
});

export const resolutionSchema = z.object({
  origin: recordOriginSchema.nullable().optional(),
  actorName: text,
  id: identity,
  questionId: identity,
  kind: z.enum(["confirmed", "followed-up", "deferred", "withdrawn"]),
  actorId: identity,
  reason: text.nullable(),
  deferredKind: text.nullable(),
  skillId: text.nullable(),
  childQuestionId: text.nullable(),
  createdAt: timestamp,
  revision: count,
  skillOutcome: z
    .object({
      kind: z.enum(["clarification", "change"]),
      versionHash: text,
      successorVersionHash: text.nullable(),
      applicabilityVersionHash: text.nullable(),
      successorLink: z
        .object({ id: identity, actorName: text, createdAt: timestamp })
        .optional(),
    })
    .optional(),
});

export const confirmedFactSchema = z.object({
  origin: recordOriginSchema.nullable().optional(),
  evidenceChanges: z.array(evidenceChangeSchema).optional(),
  attachments: z.array(answerAttachmentSchema).optional(),
  actorName: text,
  id: identity,
  questionId: identity,
  resolutionId: identity,
  text,
  locale: text,
  active: flag,
  actorId: identity,
  createdAt: timestamp,
  hash: text,
  answers: z.array(z.object({ personId: identity, revision: count })),
  evidence: z.array(questionEvidenceSchema.extend({ fileHash: text })),
  acknowledgements: z.array(
    z.object({
      personId: identity,
      personName: text,
      decision: z.enum(["acknowledged", "disputed"]),
      reason: text.nullable(),
      createdAt: timestamp,
    }),
  ),
});

export const questionnaireRecordsSchema = z.object({
  attachmentLimits: z.object({
    maxFileBytes: count,
    maxAnswerBytes: count,
    maxFiles: count,
    mediaTypes: strings,
  }),
  personId: identity,
  capabilities: z.object({
    compose: flag,
    reviewSuggestions: flag,
    resolve: flag,
    acknowledge: flag,
    comment: flag,
    raiseConcern: flag,
    resolveConcern: flag,
  }),
  assignees: z.array(
    z.object({
      personId: text.nullable(),
      name: text,
      role: text.nullable(),
    }),
  ),
  rounds: z.array(roundSchema),
  questions: z.array(questionSchema),
  answers: z.array(answerSchema),
  resolutions: z.array(resolutionSchema),
  facts: z.array(confirmedFactSchema),
  comments: z.array(questionCommentSchema),
  concerns: z.array(concernSchema),
});

export const workflowQuestionnaireViewSchema =
  questionnaireRecordsSchema.extend({
    manualFindingQuestions: z
      .array(
        z.object({
          id: identity,
          findingId: text,
          question: text,
          questionId: text.nullable(),
        }),
      )
      .optional(),
    workflow: z.object({ id: identity, name: text }),
    version: z.object({
      id: identity,
      number: count,
      locale: text,
      semanticVersion: text.nullable().optional(),
    }),
    settings: z.object({
      revision: count,
      roundSizeLimit: count.nullable(),
    }),
    pins: z.array(z.object({ skillId: identity, skillName: text, hash: text })),
  });

export const skillQuestionnaireVersionSchema = z.object({
  skillId: identity,
  versionHash: text,
  label: text.nullable(),
  createdAt: timestamp,
  retiredAt: timestamp.nullable(),
});

export const skillQuestionnaireViewSchema = questionnaireRecordsSchema.extend({
  subject: skillQuestionnaireVersionSchema.extend({
    kind: z.literal("skill"),
    id: identity,
  }),
  skill: z.object({ id: identity, name: text, groupId: identity }),
  groupName: text,
});

export const questionnaireViewSchema = z.union([
  workflowQuestionnaireViewSchema,
  skillQuestionnaireViewSchema,
]);
