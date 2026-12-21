import { z } from "zod";
import { serviceResponse } from "./service-responses.js";
export { serviceResponses } from "./service-responses.js";
import { SKILL_SCRIPT_SIDE_EFFECTS } from "./types.js";
import type { WorkflowRuntime } from "./workflow-runtime/types.js";
import {
  workflowMachineSubmissionSchema as submission,
  workflowRuntimeSchemas,
} from "./workflow-runtime/schema.js";
import {
  workflowRuntimeContractOffer,
  negotiateWorkflowRuntimeContract,
} from "./workflow-runtime/wire.js";
import { WORKFLOW_RUN_SNAPSHOT_BOUNDS } from "./workflow-runtime/limits.js";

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
const runLimits = WORKFLOW_RUN_SNAPSHOT_BOUNDS;
const envelope = z.record(z.string(), z.unknown());
const result = z.union([envelope, z.array(envelope), z.null()]);
const operationBounds = 32 * 1024 * 1024;
export const mcpResultBytes = 16 * 1024 * 1024;
function contract(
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
export const operationHosts = [
  "claude",
  "codex",
  "workbuddy",
  "antigravity",
] as const;
export const installationScopes = ["project", "user"] as const;

const hash = z.string().regex(/^[a-f0-9]{64}$/u);
const id = z
  .string()
  .min(1)
  .max(200)
  .regex(/^[A-Za-z0-9_-]+$/u);
const context = { workflowId: id, versionId: id };
const question = { ...context, questionId: id };
const answer = {
  ...question,
  revision: z.number().int().min(0),
  questionRevision: z.number().int().min(1),
};
// The service validates each value against the question's answer type.
const answerValue = z.union([
  z.string().max(4000),
  z.array(z.string().max(4000)).max(100),
  z.boolean(),
  z.number(),
  z.array(z.array(z.string().max(4000)).max(20)).max(100),
  z.null(),
]);

const local = { projectRoot: z.string().min(1).max(4096), runId: id };
const publication = { workflowId: id, publicationId: id, packageHash: hash };

const job = { ...context, jobId: id };
const localFolder = z.string().min(1).max(4096);
const folder = { ...job, folder: localFolder };

const pin = { skillId: id, hash };
const selection = {
  ...pin,
  revision: z.number().int().nonnegative(),
  correctionId: hash.optional(),
};
const text = z.string().max(8000);
const change = z.object({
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
  })
  .strict();

const target = hostTargetSchema;
const continuationResult = z
  .object({ continuation: workflowRuntimeSchemas.continuation })
  .passthrough();
const runResult = z.union([
  continuationResult,
  z
    .object({ startRequirements: workflowRuntimeSchemas.startRequirements })
    .passthrough(),
]);
const hostResult = z.union([
  z
    .object({
      previewId: id,
      preview: z.object({ digest: hash }).passthrough(),
    })
    .passthrough(),
  z
    .object({ action: z.enum(["install", "uninstall"]), packageHash: hash })
    .passthrough(),
]);

function agent<Shape extends z.ZodRawShape>(
  name: string,
  description: string,
  shape: Shape,
  profiles: OperationProfile[],
  authority: OperationAuthority,
  permission: string | undefined,
  readOnly: boolean,
  confirmation: Exclude<
    OperationConfirmation,
    "signed-in-person" | "local-decision"
  >,
  replay: OperationReplay,
  output: z.ZodType = result,
) {
  const input = z.strictObject(shape);
  return {
    ...contract(
      "mcp." + name,
      authority,
      input,
      output,
      permission ?? "authenticated",
      confirmation,
      replay,
      ["mcp"],
    ),
    input,
    name,
    description,
    profiles,
    readOnly,
    requiredPermission: permission,
  };
}

export const agentOperations = {
  start: agent(
    "start",
    "Start the published workflow after the person confirms. Ask them for every external directory shown by status, then pass externalRoots unchanged.",
    {
      ...local,
      ...publication,
      hostLabel: z.string().min(1).max(200),
      // WorkflowRuntime alone refuses root bindings, in its own words.
      externalRoots: z.unknown().optional(),
      handoff: z
        .object({
          sources: z.array(id).min(1).max(32),
          previewHash: hash,
          requestId: z
            .string()
            .regex(/^[A-Za-z0-9._-]{1,100}$/u)
            .optional(),
        })
        .strict()
        .optional(),
      testRun: z.boolean().default(false),
      confirmed: z.literal(true),
    },
    ["engineer", "operator"],
    "WorkflowRuntime",
    "operateRuns",
    false,
    "explicit",
    "run-id",
    continuationResult,
  ),
  status: agent(
    "status",
    "Read this Run or its published entry points. Before starting from results, preview handoffSources with testRun and externalRoots. Show the source set and preview hash and obtain confirmation for start.",
    {
      ...local,
      workflowId: id.optional(),
      publicationId: id.optional(),
      packageHash: hash.optional(),
      handoffSources: z.array(id).min(1).max(32).optional(),
      externalRoots: z.record(z.string(), z.string()).optional(),
      testRun: z.boolean().optional(),
    },
    ["engineer", "operator"],
    "WorkflowRuntime",
    "operateRuns",
    false,
    "deliver-only",
    "revision-action",
    runResult,
  ),
  next: agent(
    "next",
    "Read the current Node, its Skill path, required Completion evidence, and pending action.",
    local,
    ["engineer", "operator"],
    "WorkflowRuntime",
    "operateRuns",
    false,
    "deliver-only",
    "revision-action",
    continuationResult,
  ),
  submit: agent(
    "submit",
    "Send this Node's machine evidence and routing to WorkflowRuntime. People answer gates and confirmations in Badger.",
    { ...local, submission },
    ["engineer", "operator"],
    "WorkflowRuntime",
    "operateRuns",
    false,
    "none",
    "revision-action",
    continuationResult,
  ),
  request_upstream_review: agent(
    "request_upstream_review",
    "Present the current native finding for an upstream return decision. Supply its episode-relative report path. The operator chooses the destination and new scope in Badger.",
    { ...local, reportPath: z.string().min(1).max(1024) },
    ["engineer", "operator"],
    "WorkflowRuntime",
    "operateRuns",
    false,
    "none",
    "revision-action",
    continuationResult,
  ),
  reopen_stage: agent(
    "reopen_stage",
    "Apply the pinned native reopen for the current operator-approved upstream return using the host's Python interpreter. A retry reuses the saved receipt.",
    local,
    ["engineer", "operator"],
    "WorkflowRuntime",
    "operateRuns",
    false,
    "deliver-only",
    "receipt",
    continuationResult,
  ),
  recover: agent(
    "recover",
    "Recover this local Run with WorkflowRuntime. Ask the person to review any pending decision in Badger.",
    local,
    ["engineer", "operator"],
    "WorkflowRuntime",
    "operateRuns",
    false,
    "none",
    "receipt",
    continuationResult,
  ),
  my_runs: agent(
    "my_runs",
    "List your Runs reported to Badger, with their status and dashboard links.",
    {},
    ["engineer", "operator"],
    "service",
    "operateRuns",
    true,
    "none",
    "read",
    result,
  ),
  working_dossier_job: agent(
    "working_dossier_job",
    "Read the current working Semantic dossier job for an exact workflow version, including checked Skill pins, the edit schema, reviewed answers, instructions, and the dashboard review link.",
    context,
    ["engineer"],
    "kernel",
    "compose",
    true,
    "none",
    "read",
    result,
  ),
  working_dossier_sources: agent(
    "working_dossier_sources",
    "Prepare a private folder with the job's exact pinned files. Quote dossier.pinsHash from working_dossier_job. An optional localSourceRoot holds folders named for each Skill. Supply localSkillRoots keyed by Skill ID for specific folders. Locally verified files and pinned files fetched from Badger are returned with their hashes. Read the returned localPath values without executing the files.",
    {
      ...context,
      pinsHash: z.string().regex(/^[a-f0-9]{64}$/u),
      localSourceRoot: localFolder.optional(),
      localSkillRoots: z.record(id, localFolder).optional(),
    },
    ["engineer"],
    "service",
    "compose",
    false,
    "none",
    "no-automatic-retry",
    result,
  ),
  save_working_dossier: agent(
    "save_working_dossier",
    "Save a partial workflow map with its source evidence, executable node contracts and route bindings. Use the job's schema, revision and pinsHash. Supply the edit inline or write edit.json in your working_dossier_sources folder. Reuse editId and body for retries. On conflict read the current job and reconcile your edits. Return the mapping review link.",
    {
      ...context,
      edit: z.record(z.string(), z.unknown()).optional(),
      folder: localFolder.optional(),
    },
    ["engineer"],
    "kernel",
    "compose",
    false,
    "none",
    "no-automatic-retry",
    result,
  ),
  edit_skill_files: agent(
    "edit_skill_files",
    "On the Engineer's instruction, preview or save a new immutable version of a Skill pinned by this workflow. Provide the current pin hash and UTF-8 file changes. A null content deletes the named file. Saving preserves the workflow pin until separately adopted.",
    {
      ...context,
      skillId: id,
      baseHash: z.string().length(64),
      changes: z
        .array(
          z.object({
            path: z.string().min(1).max(400),
            content: z.string().max(262144).nullable(),
          }),
        )
        .min(1)
        .max(100),
      save: z.boolean().default(false),
    },
    ["engineer"],
    "service",
    "compose",
    false,
    "person-instruction",
    "no-automatic-retry",
    result,
  ),
  evaluation_status: agent(
    "evaluation_status",
    "Read evaluation jobs, progress, immutable report history, and kernel publication readiness for a workflow version. Starting an evaluation requires the person to confirm in the dashboard.",
    context,
    ["engineer"],
    "kernel",
    "compose",
    true,
    "none",
    "read",
    result,
  ),
  list_jobs: agent(
    "list_jobs",
    "List drafting jobs and their current suggestions. Read currentResultHash and currentResultPath for the latest saved draft. result and resultHash preserve the immutable first submission; later edits are in review.result and review.resultHash. Never diagnose a failed update by comparing only the original resultHash.",
    context,
    ["engineer"],
    "service",
    "compose",
    true,
    "none",
    "read",
    result,
  ),
  claim_job: agent(
    "claim_job",
    "Claim a queued job or unclaimed suggestions when the user asks. Always read the latest revision first. Write the latest saved suggestions, context, schema and pinned files to a new private folder. After finish, release, disconnect or 30 minutes without job activity, claim again and read the new folder; never reuse an old result.json as the current draft.",
    { ...job, revision: z.number().int().min(1) },
    ["engineer"],
    "kernel",
    "compose",
    false,
    "none",
    "lease-revision",
    result,
  ),
  job_assessment: agent(
    "job_assessment",
    "Read the server's assessment of the latest saved revision, reported issues, questions, prior answers and instructions. Present questions in chat by default. For an external decision, pass since=assessmentHash and waitSeconds (at most 25) to wait briefly. Resume by job ID after disconnect.",
    {
      ...job,
      since: z.string().length(64).optional(),
      waitSeconds: z.number().int().min(0).max(25).optional(),
    },
    ["engineer"],
    "kernel",
    "compose",
    true,
    "none",
    "read",
    result,
  ),
  respond_to_finding: agent(
    "respond_to_finding",
    "Act on the Engineer's explicit instruction in this conversation. Quote assessmentHash, observationId and findingId from job_assessment and reuse requestId and the original assessmentHash for retries. Read job_assessment after a change. For answer or instruct send the user's exact words. Use defer only when the Engineer asks for manual handling in Questionnaire. revise-lane queues the owning authoring lane's revision. implement requests the assigned package change, including a lane revision for a lane finding. verify requests a bounded verification. Claim the returned job in this chat. Supply the claim folder while the job is claimed. For a submitted or superseded report you may continue discussing its current findings by job ID without the old folder. On an implementation job save-working-files saves the exact submitted patch to the server's working package and invalidates the old candidate.",
    {
      ...job,
      folder: localFolder.optional(),
      action: z.enum([
        "answer",
        "defer",
        "instruct",
        "implement",
        "revise-lane",
        "verify",
        "save-working-files",
      ]),
      assessmentHash: z.string().length(64),
      requestId: id,
      observationId: z.string().length(64).optional(),
      findingId: id.optional(),
      text: z.string().min(1).max(20000).optional(),
    },
    ["engineer"],
    "kernel",
    "compose",
    false,
    "none",
    "request-id",
    result,
  ),
  submit_job: agent(
    "submit_job",
    "Read, validate and save result.json while keeping this session's claim. savedDraft reports the stored hash, content path and claim state; submittedResultHash identifies the parsed file sent. Original result/resultHash stay unchanged; later drafts are in job.review.result with job.currentResultHash. Repeat for follow-up changes. Read the assessment immediately and present issues, suggestions and questions in chat. Keep the claim until the Engineer asks to hand off. A person accepts separately in the dashboard.",
    folder,
    ["engineer"],
    "kernel",
    "compose",
    false,
    "none",
    "lease-revision",
    result,
  ),
  finish_job: agent(
    "finish_job",
    "When the Engineer explicitly asks to hand off the latest assessed draft, release this session's exclusive claim and hand the latest saved suggestions to the dashboard. Other people can then edit or claim the job again. This never accepts suggestions. Submit unsaved result.json changes first.",
    { ...folder, assessmentHash: z.string().length(64).optional() },
    ["engineer"],
    "kernel",
    "compose",
    false,
    "none",
    "lease-revision",
    result,
  ),
  release_job: agent(
    "release_job",
    "End this session's claim when the user asks. Saved suggestions become available for review and another claim; a job without suggestions returns to the queue. Supply the local folder returned by claim_job.",
    folder,
    ["engineer"],
    "kernel",
    "compose",
    false,
    "none",
    "lease-revision",
    result,
  ),
  questionnaire: agent(
    "questionnaire",
    "Read the questionnaire for a workflow version, including draft questions, submitted answers, and suggestions.",
    context,
    ["engineer"],
    "service",
    "compose",
    true,
    "none",
    "read",
    result,
  ),
  ledger: agent(
    "ledger",
    "Read the questionnaire's five-part ledger and changes since an optional published round.",
    { ...context, sinceRound: id.optional() },
    ["engineer"],
    "service",
    "compose",
    true,
    "none",
    "read",
    result,
  ),
  readiness: agent(
    "readiness",
    "Read readiness blockers by topic for the current Semantic dossier revision.",
    context,
    ["engineer"],
    "kernel",
    "compose",
    true,
    "none",
    "read",
    result,
  ),
  answer_context: agent(
    "answer_context",
    "Read the server's answer-assistance prompt, an assigned question's current revision and this person's own answer draft. Never invent the person's answer.",
    question,
    ["engineer", "expert"],
    "service",
    "answer",
    true,
    "none",
    "read",
    result,
  ),
  whoami: agent(
    "whoami",
    "Show whose personal access token this Agent uses.",
    {},
    ["engineer", "expert", "operator"],
    "service",
    undefined,
    true,
    "none",
    "read",
    result,
  ),
  inbox: agent(
    "inbox",
    "List the person's inbox items and dashboard links; use the returned cursor for the next page.",
    {
      limit: z.number().int().min(1).max(50).optional(),
      cursor: z.string().max(2000).optional(),
    },
    ["engineer", "expert", "operator"],
    "service",
    undefined,
    true,
    "none",
    "read",
    result,
  ),
  my_questions: agent(
    "my_questions",
    "Read open questions assigned to this person, with their current answers and comments. Optionally select a workflow version.",
    { workflowId: id.optional(), versionId: id.optional() },
    ["engineer", "expert"],
    "service",
    undefined,
    true,
    "none",
    "read",
    result,
  ),
  save_answer: agent(
    "save_answer",
    "Save the user's own words as a draft answer; quote the revisions you read, using revision 0 for the first draft. A free-text question takes text; other answer types take value: one option, an array of options, true or false, a number in the question's unit, or table rows matching its columns. attachments lists every attachment the draft keeps, by the IDs upload_attachment returned.",
    {
      ...answer,
      text: z.string().max(50000).optional(),
      value: answerValue.optional(),
      attachments: z.array(id).max(8).optional(),
    },
    ["engineer", "expert"],
    "service",
    "answer",
    false,
    "person-instruction",
    "revision-action",
    result,
  ),
  upload_attachment: agent(
    "upload_attachment",
    "Upload a local file the user chose for their answer; it stays private until a submitted answer lists it. Never upload real data. Quote the question revision you read, then list the returned ID in save_answer's attachments.",
    {
      ...question,
      questionRevision: z.number().int().min(1),
      file: z.string().min(1).max(4096),
      name: z.string().min(1).max(255).optional(),
      mediaType: z.string().min(1).max(100).optional(),
    },
    ["engineer", "expert"],
    "service",
    "answer",
    false,
    "none",
    "no-automatic-retry",
    result,
  ),
  submit_answer: agent(
    "submit_answer",
    "Submit a saved answer only when the user asks to send it; quote the saved answer and question revisions.",
    answer,
    ["engineer", "expert"],
    "service",
    "answer",
    false,
    "person-instruction",
    "revision-action",
    result,
  ),
  comment: agent(
    "comment",
    "Post the user's comment to a question's discussion thread.",
    { ...question, text: z.string().min(1).max(20000) },
    ["expert"],
    "service",
    "comment",
    false,
    "none",
    "no-automatic-retry",
    result,
  ),
  raise_concern: agent(
    "raise_concern",
    "Send workflow knowledge or a concern the user volunteered to the Engineer.",
    { ...context, text: z.string().min(1).max(20000) },
    ["expert"],
    "service",
    "raiseConcern",
    false,
    "none",
    "no-automatic-retry",
    result,
  ),
  upload_skill_version: agent(
    "upload_skill_version",
    "Preview a local Skill folder. To preview an edit, include its starting version's baseHash. Upload the same folder and baseHash with the previewed expectedHash and confirmationHash after the user confirms. Never upload real data. The original uploader can optionally review script effects on the Skill version in the library.",
    {
      skillId: id,
      folder: z.string().min(1).max(4096),
      baseHash: z
        .string()
        .regex(/^[a-f0-9]{64}$/u)
        .optional(),
      confirmed: z.boolean().optional(),
      expectedHash: z
        .string()
        .regex(/^[a-f0-9]{64}$/u)
        .optional(),
      confirmationHash: z
        .string()
        .regex(/^[a-f0-9]{64}$/u)
        .optional(),
    },
    ["expert"],
    "service",
    "uploadSkillVersion",
    false,
    "explicit",
    "no-automatic-retry",
    result,
  ),
  open_dashboard: agent(
    "open_dashboard",
    "Give the person a dashboard link to confirm, acknowledge, dispute, approve, publish, or answer a gate themselves. Opening it never signs off.",
    {
      ...context,
      questionId: id.optional(),
      action: z.enum([
        "confirm",
        "acknowledge",
        "dispute",
        "approve",
        "publish",
        "answer_gate",
        "review_suggestions",
      ]),
    },
    ["engineer", "expert", "operator"],
    "service",
    undefined,
    true,
    "none",
    "read",
    result,
  ),
  skill_effect_reviews: agent(
    "skill_effect_reviews",
    "List the review state of every exact workflow pin. Skip confirmed and script-free pins. For a selected pin pass skillId and hash to see every inventoried script, saved recommendation, citation, clarification and open question. Read the pinned files and invoked helpers with working_dossier_sources. Present the effects, conditional behavior, evidence and recommended choices in chat. Discuss source-file changes separately with edit_skill_files.",
    { ...context, skillId: id.optional(), hash: hash.optional() },
    ["engineer"],
    "service",
    "compose",
    true,
    "none",
    "read",
    result,
  ),
  edit_skill_effect_review: agent(
    "edit_skill_effect_review",
    "Preview changed script declarations for one exact version. Supply only changed rows, including helper citations and any answer in the person's own words. Show what changes, the reasons, conditions and unresolved questions in chat. After the person chooses, repeat with save=true, the returned previewHash and their exact instruction. This saves a versioned proposal; other rows are retained. Use a correction note for a previously confirmed set.",
    {
      ...context,
      ...selection,
      changes: z.array(change).min(1),
      note: text,
      save: z.boolean().default(false),
      previewHash: hash.optional(),
      instruction: text.optional(),
    },
    ["engineer"],
    "service",
    "compose",
    false,
    "preview-digest",
    "no-automatic-retry",
    result,
  ),
  handoff_skill_effect_reviews: agent(
    "handoff_skill_effect_reviews",
    "On the person's instruction, collect the selected complete, saved revisions into one personal confirmation per responsible uploader. Return the direct review links. Present the result in this session; opening a link does not confirm it. Use skill_effect_reviews afterwards to check which versions were confirmed.",
    { ...context, selection: z.array(z.object(selection)).min(1).max(100) },
    ["engineer"],
    "service",
    "compose",
    false,
    "none",
    "no-automatic-retry",
    result,
  ),
  list_published_workflows: agent(
    "list_published_workflows",
    "Show workflows with published packages you can install locally. Never approves or publishes a package.",
    { workflowId: id.optional() },
    ["operator"],
    "service",
    "installPublished",
    true,
    "none",
    "read",
    result,
  ),
  install_workflow: agent(
    "install_workflow",
    "Preview a published package installation and any required Badger MCP setup on this computer. Show every operation and digest to the person. Only after they confirm, repeat with previewId, digest, and confirmed:true. Never signs off service gates.",
    {
      workflowId: id,
      publicationId: id.optional(),
      packageHash: hash.optional(),
      target: target.optional(),
      command: z.string().min(1).max(4096).optional(),
      args: z.array(z.string().max(4096)).max(64).optional(),
      confirmed: z.boolean().optional(),
      previewId: id.optional(),
      digest: hash.optional(),
    },
    ["operator"],
    "installer",
    "installPublished",
    false,
    "preview-digest",
    "preview-once",
    hostResult,
  ),
  uninstall_workflow: agent(
    "uninstall_workflow",
    "Preview removal of an owned local workflow package. Protect changed files and other MCP settings. Commit only after the person confirms the returned previewId and digest.",
    {
      workflowId: id,
      target: target.optional(),
      confirmed: z.boolean().optional(),
      previewId: id.optional(),
      digest: hash.optional(),
    },
    ["operator"],
    "installer",
    "installPublished",
    false,
    "preview-digest",
    "preview-once",
    hostResult,
  ),
} as const;
export type AgentOperationName = keyof typeof agentOperations;
const location = z.union([
  localFolder,
  z.strictObject({ kind: z.literal("manual"), runRoot: localFolder }),
  z.strictObject({ kind: z.literal("standalone"), ...local }),
]);
const protocol = z.object({ nodes: z.array(envelope) }).passthrough();
const decision = z
  .object({
    kind: z.literal("decision"),
    actionId: id,
    revision: z.number().int().nonnegative(),
    choiceId: id,
    reviewer: envelope,
  })
  .passthrough();
const { execution, projection, continuation, report, startRequirements } =
  workflowRuntimeSchemas;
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
export const hostConfirmationSchema = z.strictObject({
  digest: hash,
  confirmed: z.literal(true),
});
const plan = z
  .object({
    format: z.literal("badger-host-plan-v1"),
    preview: z
      .object({ digest: hash, action: z.enum(["install", "uninstall"]) })
      .passthrough(),
    input: envelope,
  })
  .passthrough();
const install = z
  .object({
    target,
    publication: z.object(publication),
    deploymentUrl: localFolder,
    snapshot: envelope,
  })
  .passthrough();
const installed = z
  .object({
    packageHash: hash,
    action: z.enum(["install", "uninstall"]),
    packageDirectory: localFolder,
  })
  .passthrough();
function host(
  name: string,
  input: z.ZodType,
  output: z.ZodType,
  confirmation: OperationConfirmation,
  replay: OperationReplay,
) {
  return contract(
    "host." + name,
    "installer",
    input,
    output,
    "installPublished",
    confirmation,
    replay,
    ["hosts", "cli", "mcp"],
  );
}
export const hostOperations = {
  previewInstall: host("preview-install", install, plan, "none", "read"),
  previewUninstall: host(
    "preview-uninstall",
    z.object({ target, workflowId: id }),
    plan,
    "none",
    "read",
  ),
  commitHostPlan: host(
    "commit",
    hostConfirmationSchema,
    installed,
    "preview-digest",
    "preview-once",
  ),
  agentInstall: host(
    "agent-install",
    z
      .object({
        target,
        publication: z.object(publication),
        url: localFolder,
        platform: z.enum(["windows", "posix"]),
      })
      .passthrough(),
    envelope,
    "explicit",
    "preview-once",
  ),
};
export const workflowRuntimeOperationNames = Object.keys(
  runtimeOperations,
) as Array<keyof typeof runtimeOperations>;
export const scriptOperationNames = Object.values(scriptOperations).map(
  (op) => op.command,
);
export const hostOperationNames = Object.values(hostOperations).map((op) =>
  op.id.slice(5),
);
const runPath = "/runs/:runId";
const gatesPath = runPath + "/gates/:gateId";
const versionPath = "/workflows/:workflowId/versions/:versionId";
const drafts = versionPath + "/drafting-jobs";
const review = versionPath + "/review";
const questionnaire = versionPath + "/questionnaire";
const gateAnswer = {
  choiceId: z.string().min(1),
  inputs: envelope.optional(),
  rationale: z.string().optional(),
};
const confirmation = {
  confirmed: z.literal(true),
  requestId: z.string().regex(/^[A-Za-z0-9._-]{1,100}$/u),
  confirmationHash: hash,
};
const register = z.strictObject({
  ...publication,
  localRunId: id,
  hostLabel: z.string().min(1).max(200),
  testRun: z.boolean(),
  execution,
  observedPackageHash: hash.optional(),
});
const noBody = z.strictObject({});
type HttpMethod = "GET" | "POST" | "PATCH" | "PUT" | "DELETE";
function route(
  method: HttpMethod,
  path: string,
  permission: string,
  confirmation: OperationConfirmation = "none",
  replay: OperationReplay = method === "GET" ? "read" : "no-automatic-retry",
  input: z.ZodType = method === "GET" ? noBody : envelope,
  output: z.ZodType = envelope,
) {
  const adapters: OperationAdapter[] =
    confirmation === "signed-in-person"
      ? ["http", "dashboard"]
      : ["http", "dashboard", "mcp"];
  const descriptor = contract(
    "http." + method + " " + path,
    "service",
    input,
    output === envelope ? serviceResponse(method, path) : output,
    permission,
    confirmation,
    replay,
    adapters,
  );
  return { ...descriptor, method, path };
}
const human = (
  path: string,
  replay: OperationReplay = "request-id",
  input: z.ZodType = envelope,
  output: z.ZodType = envelope,
) =>
  route(
    "POST",
    path,
    "signed-in-person",
    "signed-in-person",
    replay,
    input,
    output,
  );
const recordIdentity = z.string().min(1).max(512);
export const admissionObservation = z
  .object({
    previewHash: hash,
    entryPointId: id,
    sha256: hash,
    sources: z
      .array(z.object({ runId: recordIdentity, bundleHash: hash }))
      .min(1)
      .max(32),
    reconciliation: z.object({
      policy: z.literal("keep-distinct-v1"),
      orderedBundles: z.array(hash).min(1).max(32),
      conflicts: z
        .array(
          z.object({
            boundary: recordIdentity,
            variants: z.array(hash.nullable()).min(2).max(32),
          }),
        )
        .max(128),
    }),
  })
  .refine(
    ({ sources, reconciliation }) =>
      sources.length === reconciliation.orderedBundles.length &&
      new Set(sources.map((source) => source.bundleHash)).size ===
        sources.length &&
      sources.every(
        (source, index) =>
          source.bundleHash === reconciliation.orderedBundles[index],
      ) &&
      new Set(reconciliation.conflicts.map((conflict) => conflict.boundary))
        .size === reconciliation.conflicts.length &&
      reconciliation.conflicts.every(
        (conflict) =>
          conflict.variants.length === sources.length &&
          new Set(conflict.variants).size > 1,
      ),
  );
const lineage = z.looseObject({
  schemaRevision: z.literal(1),
  truncated: z.boolean(),
  records: z
    .array(
      z.looseObject({
        id: recordIdentity,
        kind: recordIdentity,
        freshness: z.enum(["current", "stale", "unknown"]),
        parents: z.array(recordIdentity).max(16),
      }),
    )
    .max(128),
});
const publishedRecord = z.looseObject({
  id: recordIdentity,
  workflowVersionId: recordIdentity,
  versionNumber: z.number().int().positive(),
  versionName: z.string(),
  semanticVersion: z.string().nullable().optional(),
  reviewId: recordIdentity,
  packageId: recordIdentity,
  packageHash: hash,
  publisherId: recordIdentity,
  publisherName: z.string(),
  publishedAt: recordIdentity,
  fileCount: z.number().int().nonnegative(),
});
const packageFileRecord = z.looseObject({
  path: z.string().min(1).max(4096),
  bytes: z.number().int().nonnegative(),
  owner: z.enum(["auto", "source", "authored"]),
  sha256: hash,
});
const runtimePinRecord = z.strictObject({
  runtimeBuildId: recordIdentity,
  runtimeContractVersion: z.literal(1),
  protocolSchemaVersion: z.union([z.literal(1), z.literal(2)]),
  packageSchemaVersion: z.literal(1),
  compatibilityPolicy: z.literal("pinned-v1"),
});
const publishedSnapshot = z
  .object({
    publication: publishedRecord.extend({
      runtimeCompatibility: runtimePinRecord.nullable().optional(),
    }),
    snapshot: z.looseObject({
      packageHash: hash,
      inventory: z.array(packageFileRecord).min(1),
      files: z
        .array(
          z.looseObject({
            path: z.string().min(1).max(4096),
            content: z.string(),
          }),
        )
        .min(1),
    }),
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
const statusRecord = z.looseObject({
  id: recordIdentity,
  status: z.enum(["queued", "running", "failed", "succeeded", "cancelled"]),
});
const jobResult = z.object({ job: statusRecord });
const readySection = z.looseObject({
  state: recordIdentity,
  blockers: z.array(z.string()),
});
const composite = readySection.extend({
  authoring: readySection,
  runtime: readySection,
  publication: readySection,
});
const releaseHashes = z.looseObject({ package: hash });
const signOffPreview = z.object({
  preview: z.looseObject({
    confirmationHash: hash,
    boundHashes: releaseHashes,
    workflowVersionId: recordIdentity,
    gate: recordIdentity,
    runtimeCompatibility: runtimePinRecord.nullable().optional(),
  }),
});
const signOff = z.object({
  confirmation: z.looseObject({
    id: recordIdentity,
    confirmationHash: hash,
    boundHashes: releaseHashes,
  }),
});
export const dashboardRecords = {
  publication: publishedRecord,
  publications: z.object({ publications: z.array(publishedRecord) }),
  publishedPackage: publishedSnapshot,
  jobResult,
  signOffPreview,
  signOff,
  run: z.looseObject({
    id: recordIdentity,
    workflowId: recordIdentity,
    localRunId: recordIdentity,
    publicationId: recordIdentity,
    packageHash: hash,
    lastSequence: z.number().int().nonnegative(),
    needsRecovery: z.boolean(),
    integrityFindings: z.array(
      z.looseObject({ code: recordIdentity, message: z.string() }),
    ),
    provenance: lineage.optional(),
    runtimeContract: z
      .looseObject({
        contractVersion: z.literal(1),
        capabilities: z.array(recordIdentity),
      })
      .optional(),
  }),
  gate: z.looseObject({
    id: recordIdentity,
    state: z.enum(["open", "answered", "superseded"]),
    revision: z.number().int().nonnegative(),
    pendingAction: z.looseObject({ id: recordIdentity }),
    canAnswer: z.boolean(),
    answer: z
      .looseObject({
        actorId: recordIdentity,
        answeredAt: z.string(),
        submission: envelope,
      })
      .nullable(),
  }),
  job: z.looseObject({
    id: recordIdentity,
    kind: recordIdentity,
    status: recordIdentity,
  }),
  review: z.looseObject({
    currentPackageHash: hash.nullable(),
    passingReportId: recordIdentity.nullable(),
    approvalId: recordIdentity.nullable(),
    canPublish: z.boolean(),
    readiness: composite.nullable(),
    reviews: z.array(
      z.looseObject({
        id: recordIdentity,
        packageHash: hash,
        reviewerName: z.string(),
        approvedAt: recordIdentity,
        invalidatedAt: z.string().nullable(),
      }),
    ),
    publications: z.array(publishedRecord),
    provenance: lineage.optional(),
  }),
  evaluations: z.looseObject({
    canEvaluate: z.boolean(),
    jobs: z.array(statusRecord),
    passingReportId: recordIdentity.nullable(),
    readiness: composite.nullable(),
    currentPackageHash: hash.nullable(),
    reports: z.array(
      z.looseObject({
        id: recordIdentity,
        packageHash: hash,
        report: z.looseObject({
          passed: z.boolean(),
          checks: z.array(
            z.looseObject({ id: recordIdentity, passed: z.boolean() }),
          ),
        }),
      }),
    ),
  }),
  package: z.looseObject({
    canGenerate: z.boolean(),
    currentStateHash: hash.nullable(),
    package: z
      .looseObject({
        id: recordIdentity,
        scaffoldHash: hash,
        assembledHash: hash.nullable(),
        files: z.array(packageFileRecord),
      })
      .nullable(),
    jobs: z.array(statusRecord),
  }),
};
const runView = z.object({ run: dashboardRecords.run });
const listRuns = z.object({ runs: z.array(dashboardRecords.run) });
const readRun = (suffix: string = "", output: z.ZodType = runView) =>
  route("GET", runPath + suffix, "readRun", "none", "read", noBody, output);
const reportBatch = z
  .object({
    events: z.array(workflowRuntimeSchemas.event).max(runLimits.maxBatchEvents),
    projection: projection.optional(),
    continuation: continuation.optional(),
  })
  .passthrough();
export const runRoutes = {
  mine: route("GET", "/me/runs", "readRun", "none", "read", noBody, listRuns),
  workflow: route(
    "GET",
    "/workflows/:workflowId/runs",
    "readRun",
    "none",
    "read",
    noBody,
    listRuns,
  ),
  access: route("GET", "/workflows/:workflowId/runs/access", "operateRuns"),
  detail: readRun(),
  binding: readRun("/access"),
  flow: readRun(
    "/flow",
    z.looseObject({
      nodes: z.array(z.looseObject({ id: recordIdentity, label: z.string() })),
      edges: z.array(
        z.looseObject({
          from: recordIdentity,
          to: recordIdentity,
          label: z.string(),
        }),
      ),
    }),
  ),
  gates: readRun(
    "/gates",
    z.object({ gates: z.array(dashboardRecords.gate).max(100) }),
  ),
  delivery: route(
    "GET",
    runPath + "/gate-answer",
    "operateRuns",
    "deliver-only",
  ),
  register: route(
    "POST",
    runPath,
    "operateRuns",
    "none",
    "run-id",
    register,
    runView,
  ),
  events: route(
    "POST",
    runPath + "/events",
    "operateRuns",
    "none",
    "revision-action",
    reportBatch,
    z.object({ lastSequence: z.number().int().nonnegative() }).passthrough(),
  ),
  recovery: route(
    "POST",
    runPath + "/recovery",
    "operateRuns",
    "none",
    "request-id",
    workflowRuntimeSchemas.recovery,
  ),
  preview: human(
    gatesPath + "/preview",
    "read",
    z.strictObject(gateAnswer),
    z.object({
      preview: z.looseObject({
        decision: z.looseObject({
          decisionId: recordIdentity,
          bindingHash: hash,
          confirmationHash: hash,
        }),
        confirmationHash: hash,
      }),
    }),
  ),
  answer: human(
    gatesPath + "/answer",
    "request-id",
    z.strictObject({ ...gateAnswer, ...confirmation }),
    z.object({
      answer: z.looseObject({
        actorId: recordIdentity,
        answeredAt: z.string(),
        submission: envelope,
      }),
    }),
  ),
};
export const workflowRoutes = {
  jobs: route(
    "GET",
    drafts,
    "compose",
    "none",
    "read",
    noBody,
    z.object({ jobs: z.array(dashboardRecords.job) }),
  ),
  questionnaire: route("GET", questionnaire, "read"),
  effects: route("GET", versionPath + "/skill-effect-reviews", "compose"),
  review: route(
    "GET",
    review,
    "read",
    "none",
    "read",
    noBody,
    dashboardRecords.review,
  ),
  publications: route(
    "GET",
    "/workflows/:workflowId/publications",
    "readPublished",
    "none",
    "read",
    noBody,
    dashboardRecords.publications,
  ),
  published: route(
    "GET",
    "/workflows/:workflowId/publications/:publicationId/package",
    "readPublished",
    "none",
    "read",
    noBody,
    dashboardRecords.publishedPackage,
  ),
  evaluations: route(
    "GET",
    versionPath + "/evaluations",
    "read",
    "none",
    "read",
    noBody,
    dashboardRecords.evaluations,
  ),
  evaluate: human(
    versionPath + "/evaluations",
    "request-id",
    z.strictObject({
      confirmed: z.literal(true),
      requestId: confirmation.requestId,
      packageHash: hash,
    }),
    jobResult,
  ),
  dossier: route("GET", versionPath + "/working-dossier", "read"),
  editDossier: route(
    "PATCH",
    versionPath + "/working-dossier",
    "compose",
    "person-instruction",
    "request-id",
  ),
};
const jobPath = drafts + "/:jobId";
const questions = questionnaire + "/questions/:questionId";
const versionStudy = versionPath + "/source-study";
const skill = "/skills/:skillId";
const skillVersion = skill + "/versions/:versionHash";
function questionnaireRoutes(base: string) {
  const question = base + "/questions/:questionId";
  const round = base + "/rounds/:roundId";
  const fact = base + "/facts/:factId";
  return [
    route("GET", base + "/attachments/:attachmentId", "read"),
    route("POST", question + "/attachments", "answer", "person-instruction"),
    route("POST", base + "/rounds", "compose"),
    route("PATCH", question, "compose", "none", "revision-action"),
    route("GET", round + "/publish-preview", "read"),
    route("POST", round + "/questions", "compose"),
    route(
      "POST",
      round + "/submit",
      "answer",
      "person-instruction",
      "revision-action",
    ),
    human(round + "/publish"),
    route(
      "PUT",
      question + "/answer",
      "answer",
      "person-instruction",
      "revision-action",
    ),
    route(
      "POST",
      question + "/submit",
      "answer",
      "person-instruction",
      "revision-action",
    ),
    human(question + "/resolution-preview", "read"),
    human(question + "/resolve"),
    human(fact + "/acknowledgement-preview", "read"),
    human(fact + "/acknowledge"),
    route("POST", question + "/comments", "comment", "person-instruction"),
    route(
      "PATCH",
      base + "/comments/:commentId",
      "comment",
      "person-instruction",
      "revision-action",
    ),
  ];
}
const otherRoutes = [
  ...questionnaireRoutes(questionnaire),
  ...questionnaireRoutes(skillVersion + "/questionnaire"),
  route("GET", skillVersion + "/questionnaire", "read"),
  human(
    skillVersion +
      "/questionnaire/questions/:questionId/link-successor-preview",
    "read",
  ),
  human(skillVersion + "/questionnaire/questions/:questionId/link-successor"),
  route("GET", "/questionnaire", "read"),
  route("GET", "/questionnaire/questions/:questionId", "read"),
  route("GET", "/questionnaire/concerns/:concernId", "read"),
  route(
    "PUT",
    questionnaire + "/settings",
    "compose",
    "none",
    "revision-action",
  ),
  human(questionnaire + "/concerns/:concernId/resolve-preview", "read"),
  human(questionnaire + "/concerns/:concernId/resolve"),
  ...["inferences", "assumptions"].flatMap((kind) => {
    const path = questionnaire + "/" + kind;
    return [
      route("GET", path, "read"),
      route("POST", path, "compose"),
      route("GET", path + "/:id", "read"),
      route("PATCH", path + "/:id", "compose", "none", "revision-action"),
      route("DELETE", path + "/:id", "compose", "none", "revision-action"),
    ];
  }),
  route("GET", versionStudy, "read"),
  ...["facts", "interfaces"].flatMap((kind) => {
    const path = versionStudy + "/" + kind;
    return [
      route("GET", path, "read"),
      route("POST", path, "compose"),
      route("GET", path + "/:id", "read"),
      route("PATCH", path + "/:id", "compose", "none", "revision-action"),
      route("DELETE", path + "/:id", "compose", "none", "revision-action"),
      route("GET", path + "/:id/evidence/:index", "read"),
    ];
  }),
  route("GET", versionPath + "/stage-prompts/:stage", "read"),
  route("GET", versionPath + "/plan", "read"),
  route("POST", versionPath + "/plan/preview", "compose", "none", "read"),
  human(versionPath + "/plan/save", "revision-action"),
  route("GET", versionPath + "/dossier", "read"),
  route("POST", versionPath + "/dossier/preview", "compose", "none", "read"),
  human(versionPath + "/dossier/compose", "revision-action"),
  route("GET", versionPath + "/proposal", "read"),
  human(versionPath + "/proposal/initialize"),
  ...[
    "/workflows",
    "/workflows/:workflowId/versions",
    versionPath + "/pins",
  ].flatMap((path) => [
    route("GET", path, "read"),
    route("POST", path, "manageWorkflow", "explicit"),
  ]),
  ...["/workflows/:workflowId", versionPath].flatMap((path) => [
    route("GET", path, "read"),
    route("PATCH", path, "manageWorkflow", "explicit", "revision-action"),
  ]),
  route(
    "DELETE",
    versionPath + "/pins/:id",
    "compose",
    "explicit",
    "revision-action",
  ),
  route("GET", versionPath + "/source-check", "read"),
  route("GET", versionPath + "/jobs", "read"),
  ...[
    "/skills",
    skill,
    skill + "/versions",
    skill + "/backlog",
    skill + "/diff",
    skill + "/repositories",
    skillVersion,
    skillVersion + "/files",
    skillVersion + "/removal",
    skillVersion + "/download",
    skillVersion + "/effects",
    skillVersion + "/effects/evidence",
    "/skill-effect-handoffs/:hash",
  ].map((path) => route("GET", path, "readSkill")),
  route("POST", "/skills", "manageSkill", "explicit"),
  route("POST", skill + "/repositories", "manageSkill", "explicit"),
  route(
    "POST",
    skill + "/versions",
    "uploadSkillVersion",
    "preview-digest",
    "receipt",
  ),
  route(
    "POST",
    skill + "/upload-preview",
    "uploadSkillVersion",
    "none",
    "read",
  ),
  route("POST", skill + "/git-preview", "uploadSkillVersion", "none", "read"),
  route(
    "PATCH",
    skillVersion + "/label",
    "manageSkill",
    "explicit",
    "revision-action",
  ),
  route("DELETE", skillVersion, "manageSkill", "explicit", "revision-action"),
  ...["", "/route", "/clarify", "/preview"].map((action) =>
    route(
      "POST",
      skillVersion + "/effects" + action,
      "reviewSkill",
      "person-instruction",
      action === "/preview" ? "read" : "revision-action",
    ),
  ),
  human(skillVersion + "/effects/confirm"),
  human("/skill-effect-handoffs/:hash/confirm"),
  human("/skill-effect-handoffs/:hash/refresh", "revision-action"),
  route("GET", "/audit-events", "audit"),
  route("GET", "/me", "authenticated"),
  route("GET", "/me/questions", "authenticated"),
  route("GET", "/me/inbox", "authenticated"),
  route("GET", "/me/mcp", "authenticated"),
  route("GET", "/publications", "installPublished"),
  route("GET", jobPath, "compose"),
  route("DELETE", jobPath, "compose", "person-instruction", "revision-action"),
  route("POST", drafts, "compose"),
  ...["prompt", "assessment"].map((action) =>
    route("GET", jobPath + "/" + action, "compose"),
  ),
  ...["claim", "submit", "finish", "renew", "release"].map((action) =>
    route("POST", jobPath + "/" + action, "compose", "none", "lease-revision"),
  ),
  route(
    "POST",
    jobPath + "/respond",
    "compose",
    "person-instruction",
    "request-id",
  ),
  ...[
    "review",
    "review-claim",
    "reconcile-plan",
    "request-plan-repair",
    "return-plan",
    "accept-preview",
    "accept",
    "reject-preview",
    "reject",
  ].map((action) =>
    human(
      jobPath + "/" + action,
      action.endsWith("preview")
        ? "read"
        : ["accept", "reject"].includes(action)
          ? "request-id"
          : "lease-revision",
    ),
  ),
  ...["approve", "publish"].flatMap((action) => [
    human(review + "/" + action + "-preview", "read", envelope, signOffPreview),
    human(
      review + "/" + action,
      "request-id",
      z.strictObject(confirmation),
      signOff,
    ),
  ]),
  ...[
    "sources",
    "source-study/:recordId",
    "dossier",
    "plan",
    "proposal",
    "generation",
    "workflow-build",
  ].flatMap((gate) => {
    const path = versionPath + "/gates/" + gate;
    return [
      route("GET", path, "read"),
      human(path + "/preview", "read"),
      human(path + "/commit"),
    ];
  }),
  ...["", "/file", "/authoring", "/findings"].map((action) =>
    route(
      "GET",
      versionPath + "/package" + action,
      "read",
      "none",
      "read",
      noBody,
      action ? envelope : dashboardRecords.package,
    ),
  ),
  ...[
    "generate",
    "assemble-preview",
    "assemble",
    "authoring-jobs",
    "findings",
  ].map((action) =>
    human(
      versionPath + "/package/" + action,
      action.endsWith("preview") ? "read" : "request-id",
    ),
  ),
  route("GET", versionPath + "/working-dossier/job", "compose"),
  route(
    "POST",
    versionPath + "/working-dossier/files",
    "compose",
    "none",
    "read",
  ),
  route("GET", versionPath + "/working-dossier/evidence", "read"),
  ...["preview", "save", "handoff"].map((action) =>
    route(
      "POST",
      versionPath + "/skill-effect-reviews/" + action,
      "compose",
      action === "save" ? "preview-digest" : "person-instruction",
      action === "preview" ? "read" : "revision-action",
    ),
  ),
  route("GET", questions + "/prompt", "answer"),

  route(
    "POST",
    questionnaire + "/concerns",
    "raiseConcern",
    "person-instruction",
  ),
  route("GET", questionnaire + "/ledger", "compose"),
];
export const httpOperations = [
  ...Object.values(runRoutes),
  ...Object.values(workflowRoutes),
  ...otherRoutes,
];
export const httpOperationNames = httpOperations.map(
  (operation) => operation.id,
);
export const humanOnlyOperationNames = [
  "answer-gate",
  "confirm-generation",
  "approve-package",
  "publish-package",
  "accept-authoring-output",
  "acknowledge-fact",
] as const;
const asInventory = (
  operation: OperationContract,
  humanOnly = operation.confirmation === "signed-in-person",
): OperationInventoryEntry => ({ ...operation, humanOnly });
const serviceOperations = [
  contract(
    "health.GET /health",
    "service",
    noBody,
    envelope,
    "public",
    "none",
    "read",
    ["http"],
  ),
  ...[
    "/groups",
    "/members",
    "/invitations",
    "/me/preferences",
    "/me/events",
    "/search",
  ].map((path) => route("GET", path, "authenticated")),
  route(
    "PATCH",
    "/me/inbox/:itemId",
    "authenticated",
    "none",
    "revision-action",
  ),
  route("PUT", "/me/preferences", "authenticated", "none", "revision-action"),
  ...[
    "/me/tokens",
    "/me/tokens/workflow-roles",
    "/me/robots",
    "/me/robot-routes",
    "/me/robot-deliveries",
    "/me/notifications",
  ].map((path) => route("GET", path, "signed-in-person", "signed-in-person")),
  ...[
    "/admin/integrations",
    "/admin/robots",
    "/admin/prompt-templates",
    "/admin/prompt-templates/:id",
    "/admin/prompt-templates/:id/history",
  ].map((path) => route("GET", path, "administrator", "signed-in-person")),
  route(
    "PUT",
    "/admin/prompt-templates/:id",
    "administrator",
    "signed-in-person",
    "revision-action",
  ),
  route(
    "POST",
    "/admin/prompt-templates/:id/preview",
    "administrator",
    "signed-in-person",
    "read",
  ),
  route(
    "PUT",
    "/admin/robots/:id",
    "administrator",
    "signed-in-person",
    "revision-action",
  ),
  ...[
    "/me/tokens",
    "/me/robots",
    "/me/robots/:id/test",
    "/me/robot-routes",
    "/bindings",
    "/bindings/:id/invitation-email",
    "/groups",
  ].map((path) => human(path, "no-automatic-retry")),
  ...[
    "/me/tokens/:id",
    "/me/robots/:id",
    "/me/robot-routes/:id",
    "/groups/:id",
    "/bindings/:id",
  ].map((path) =>
    route(
      "DELETE",
      path,
      "signed-in-person",
      "signed-in-person",
      "revision-action",
    ),
  ),
  ...["/me/robots/:id", "/me/robot-routes/:id", "/me/notifications"].map(
    (path) =>
      route(
        "PUT",
        path,
        "signed-in-person",
        "signed-in-person",
        "revision-action",
      ),
  ),
  ...["/groups/:id", "/bindings/:id"].map((path) =>
    route("PATCH", path, "manageRoles", "signed-in-person", "revision-action"),
  ),
  ...["/groups/:id/notifications", "/workflows/:id/notifications"].flatMap(
    (base) => [
      route("GET", base + "/channel", "notifications"),
      route("GET", base + "/deliveries", "notifications"),
      route(
        "PUT",
        base + "/channel",
        "notifications",
        "signed-in-person",
        "revision-action",
      ),
      route(
        "DELETE",
        base + "/channel",
        "notifications",
        "signed-in-person",
        "revision-action",
      ),
    ],
  ),
  route("GET", "/workflows/:id/notifications/waiting", "notifications"),
  human("/workflows/:id/notifications/remind", "no-automatic-retry"),
];
const creatorOperations = [
  ...[
    "guide",
    "source-check",
    "propose",
    "authoring-plan",
    "authoring-status",
    "authoring-dispatch",
    "review",
    "questionnaire-handoff",
  ].map((name) =>
    contract(
      "cli." + name,
      "kernel",
      envelope,
      result,
      "local-project",
      "none",
      "read",
      ["cli"],
    ),
  ),
  contract(
    "cli.eval",
    "kernel",
    envelope,
    result,
    "local-project",
    "none",
    "no-automatic-retry",
    ["cli"],
  ),
  ...[
    "migrate",
    "authoring-record",
    "assemble",
    "init",
    "generate",
    "approve",
    "publish",
    "distribute",
  ].map((name) =>
    contract(
      "cli." + name,
      "kernel",
      envelope,
      result,
      "local-project",
      "explicit",
      "no-automatic-retry",
      ["cli"],
    ),
  ),
];
export const operationInventory: readonly OperationInventoryEntry[] =
  Object.freeze([
    ...serviceOperations.map((operation) => asInventory(operation)),
    ...creatorOperations.map((operation) => asInventory(operation)),
    ...Object.values(runtimeOperations).map((operation) =>
      asInventory(operation),
    ),
    ...Object.values(scriptOperations).map((operation) =>
      asInventory(operation),
    ),
    ...Object.values(hostOperations).map((operation) => asInventory(operation)),
    ...httpOperations.map((operation) =>
      asInventory(operation, operation.confirmation === "signed-in-person"),
    ),
    ...humanOnlyOperationNames.map((name) =>
      asInventory(
        contract(
          "human." + name,
          "service",
          envelope,
          result,
          "signed-in-person",
          "signed-in-person",
          "request-id",
          ["http", "dashboard"],
        ),
        true,
      ),
    ),
    ...Object.values(agentOperations).map((operation) =>
      asInventory(operation),
    ),
  ]);
export function operationPath(
  operation: { path: string },
  values: Record<string, string> = {},
) {
  return operation.path.replace(/:([A-Za-z]+)/gu, (_, key: string) => {
    const value = values[key];
    if (!value) throw new Error("Missing operation path parameter " + key);
    return encodeURIComponent(value);
  });
}
const runPaths = new Set(Object.values(runRoutes));
export const apiOperations = [
  ...httpOperations,
  ...serviceOperations.filter(
    (entry): entry is ReturnType<typeof route> => "path" in entry,
  ),
];
const registeredRoutes = apiOperations.map((operation) => ({
  operation,
  group: runPaths.has(operation) ? "runs" : operation.path.split("/")[5],
  pattern: new RegExp(
    "^/api/v1" + operation.path.replace(/:[A-Za-z]+/gu, "([^/]+)") + "$",
    "u",
  ),
}));
export function httpOperation(method: string, path: string) {
  const verb = method === "HEAD" ? "GET" : method;
  return registeredRoutes.find(
    ({ operation, pattern }) => operation.method === verb && pattern.test(path),
  )?.operation;
}
export function httpMethods(
  path: string,
  group:
    | "runs"
    | "drafting-jobs"
    | "review"
    | "package"
    | "evaluations"
    | "working-dossier",
) {
  const methods = registeredRoutes
    .filter((route) => route.group === group && route.pattern.test(path))
    .map(({ operation }) => operation.method);
  return methods.length
    ? methods
        .flatMap((method) => (method === "GET" ? ["GET", "HEAD"] : [method]))
        .join(", ")
    : null;
}
export type AgentArguments<Name extends AgentOperationName> = z.output<
  (typeof agentOperations)[Name]["input"]
>;
export function operationInput(contract: OperationContract, value: unknown) {
  if (
    new TextEncoder().encode(JSON.stringify(value) ?? "").length >
    contract.inputBytes
  )
    throw new Error("Operation input exceeds its byte limit");
  return contract.input.parse(value);
}
export function requireOperationCompatibility(
  operation: OperationContract,
  offer:
    { contractVersion: number; capabilities: readonly string[] } | undefined,
) {
  if (
    operation.compatibility === "runtime-v1" &&
    offer !== undefined &&
    !negotiateWorkflowRuntimeContract(
      offer,
      workflowRuntimeContractOffer.capabilities,
    ).compatible
  )
    throw new Error("The Run mirror does not support this Runtime Contract");
}
