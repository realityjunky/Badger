import { z } from "zod";
import { trialRunReportSchema } from "./eval/trial-run.js";
import {
  draftingJobsSchema,
  evaluationsViewSchema,
  jobResultSchema,
  packageViewSchema,
  publicationTrialResultSchema,
  publicationTrialsSchema,
  publishedPackageReadSchema,
  publishedPackagesSchema,
  reviewViewSchema,
  runAccessGrantSchema,
  runAccessSchema,
  runAnswerSchema,
  runEventsSchema,
  runFlowSchema,
  runGatesSchema,
  runListSchema,
  runPreviewSchema,
  runViewSchema,
  signOffPreviewSchema,
  signOffSchema,
  skillQuestionnaireViewSchema,
  workflowQuestionnaireViewSchema,
  workingDossierViewSchema,
} from "./service-responses-dashboard.js";
const text = z.string();
const identity = text.min(1).max(512);
const count = z.number().int().nonnegative();
const record = z.record(z.string(), z.unknown());
const flag = z.boolean();
const list = z.array(z.unknown());
const rows = z.array(record);
const strings = z.array(text);
const identified = z.object({ id: identity });
const named = identified.extend({ name: text });
const digest = text.regex(/^[a-f0-9]{64}$/u);
const pin = z.object({ skillId: identity, hash: digest });
const draft = identified.extend({
  kind: identity,
  status: identity,
  revision: count,
});
const binary = z.instanceof(Uint8Array);
const eventStream = text.min(1);
const attachmentResult = z.object({ attachment: record });
const roundResult = z.object({ round: record, job: record.optional() });
const questionResult = z.object({ question: record });
const previewResult = z.object({ preview: record });
const submittedAnswers = z.object({ answers: rows });
const savedAnswer = z.object({ answer: record });
const resolutionResult = z.object({ resolution: record });
const acknowledgement = z.object({ acknowledgement: record });
const commentResult = z.object({ comment: record });
const collection = z.object({ records: rows });
const recordResult = z.object({ record: record });
const history = z.object({ record: record, revisions: rows });
const evidence = z.object({ evidence: record, lines: list });
const jobResult = jobResultSchema;
const effectReview = z.object({ review: record });
const draftResult = z.object({ job: draft });
const gateHistory = z.object({
  confirmation: record.nullable(),
  confirmations: rows,
});
const gateCommit = z.object({ confirmation: record });
const deliveries = z.object({ deliveries: rows });
const robotResult = z.object({
  linkCommand: text.nullable(),
  linkExpiresAt: text.nullable(),
  robot: record,
});
const removed = z.object({ removed: flag });
const channel = z.object({
  channel: record.nullable(),
  inheritedChannel: record.nullable().optional(),
});
const channelResult = z.object({ channel: record, testDeliveryId: identity });
const channelDeleted = z.object({ channel: z.null() });
export const serviceResponses = {
  "GET /me/runs": runListSchema,
  "GET /workflows/:workflowId/runs": runListSchema,
  "GET /workflows/:workflowId/runs/access": runAccessGrantSchema,
  "GET /runs/:runId": runViewSchema,
  "GET /runs/:runId/access": runAccessSchema,
  "GET /runs/:runId/flow": runFlowSchema,
  "GET /runs/:runId/gates": runGatesSchema,
  "POST /runs/:runId": runViewSchema,
  "POST /runs/:runId/events": runEventsSchema,
  "POST /runs/:runId/gates/:gateId/preview": runPreviewSchema,
  "POST /runs/:runId/gates/:gateId/answer": runAnswerSchema,
  "GET /runs/:runId/gate-answer": z.object({
    answer: record.nullable(),
    refresh: flag.optional(),
  }),
  "POST /runs/:runId/recovery": z.object({ needsRecovery: flag }),
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs":
    draftingJobsSchema,
  "GET /workflows/:workflowId/versions/:versionId/review": reviewViewSchema,
  "GET /workflows/:workflowId/publications": publishedPackagesSchema,
  "GET /workflows/:workflowId/publications/:publicationId/package":
    publishedPackageReadSchema,
  "GET /workflows/:workflowId/publications/:publicationId/trials":
    publicationTrialsSchema,
  "POST /workflows/:workflowId/publications/:publicationId/trials":
    publicationTrialResultSchema,
  "GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/report":
    trialRunReportSchema,
  "GET /workflows/:workflowId/publications/:publicationId/trials/:trialId/transcript":
    binary,
  "POST /workflows/:workflowId/publications/:publicationId/trials/:trialId/accept":
    publicationTrialResultSchema,
  "GET /workflows/:workflowId/versions/:versionId/evaluations":
    evaluationsViewSchema,
  "POST /workflows/:workflowId/versions/:versionId/evaluations":
    jobResultSchema,
  "POST /workflows/:workflowId/versions/:versionId/review/approve-preview":
    signOffPreviewSchema,
  "POST /workflows/:workflowId/versions/:versionId/review/approve":
    signOffSchema,
  "POST /workflows/:workflowId/versions/:versionId/review/publish-preview":
    signOffPreviewSchema,
  "POST /workflows/:workflowId/versions/:versionId/review/publish":
    signOffSchema,
  "GET /workflows/:workflowId/versions/:versionId/package": packageViewSchema,
  "GET /workflows/:workflowId/versions/:versionId/questionnaire":
    workflowQuestionnaireViewSchema,
  "GET /workflows/:workflowId/versions/:versionId/skill-effect-reviews":
    z.object({ skills: rows }),
  "GET /workflows/:workflowId/versions/:versionId/working-dossier":
    workingDossierViewSchema,
  "PATCH /workflows/:workflowId/versions/:versionId/working-dossier":
    workingDossierViewSchema,
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/attachments/:attachmentId":
    binary,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/attachments":
    attachmentResult,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds":
    roundResult,
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId":
    questionResult,
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish-preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/questions":
    questionResult,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/submit":
    submittedAnswers,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/rounds/:roundId/publish":
    z.object({ round: record }),
  "PUT /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/answer":
    savedAnswer,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/submit":
    submittedAnswers,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolution-preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/resolve":
    resolutionResult,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledgement-preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/facts/:factId/acknowledge":
    acknowledgement,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/comments":
    commentResult,
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/comments/:commentId":
    commentResult,
  "GET /skills/:skillId/versions/:versionHash/questionnaire/attachments/:attachmentId":
    binary,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/attachments":
    attachmentResult,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds":
    roundResult,
  "PATCH /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId":
    questionResult,
  "GET /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish-preview":
    previewResult,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/questions":
    questionResult,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/submit":
    submittedAnswers,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/rounds/:roundId/publish":
    z.object({ round: record }),
  "PUT /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/answer":
    savedAnswer,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/submit":
    submittedAnswers,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolution-preview":
    previewResult,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/resolve":
    resolutionResult,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledgement-preview":
    previewResult,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/facts/:factId/acknowledge":
    acknowledgement,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/comments":
    commentResult,
  "PATCH /skills/:skillId/versions/:versionHash/questionnaire/comments/:commentId":
    commentResult,
  "GET /skills/:skillId/versions/:versionHash/questionnaire":
    skillQuestionnaireViewSchema,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor-preview":
    previewResult,
  "POST /skills/:skillId/versions/:versionHash/questionnaire/questions/:questionId/link-successor":
    z.object({ successorLink: record }),
  "GET /questionnaire": z.object({
    skillVersions: rows.optional(),
    versions: rows,
  }),
  "GET /questionnaire/questions/:questionId": z.union([
    z.object({ workflowId: identity, versionId: identity }),
    z.object({
      kind: z.literal("skill"),
      skillId: identity,
      versionHash: digest,
    }),
  ]),
  "GET /questionnaire/concerns/:concernId": z.object({
    versionId: identity,
    workflowId: identity,
  }),
  "PUT /workflows/:workflowId/versions/:versionId/questionnaire/settings":
    z.object({ settings: record }),
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve-preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns/:concernId/resolve":
    z.object({ concern: record, question: record.nullable() }),
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences":
    collection,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/inferences":
    recordResult,
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id":
    history,
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id":
    recordResult,
  "DELETE /workflows/:workflowId/versions/:versionId/questionnaire/inferences/:id":
    recordResult,
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions":
    collection,
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/assumptions":
    recordResult,
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id":
    history,
  "PATCH /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id":
    recordResult,
  "DELETE /workflows/:workflowId/versions/:versionId/questionnaire/assumptions/:id":
    recordResult,
  "GET /workflows/:workflowId/versions/:versionId/source-study": z.object({
    effects: rows,
    facts: rows,
    interfaces: rows,
    studies: rows,
  }),
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts": z.object(
    { records: rows, provenance: record },
  ),
  "POST /workflows/:workflowId/versions/:versionId/source-study/facts":
    recordResult,
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id":
    history,
  "PATCH /workflows/:workflowId/versions/:versionId/source-study/facts/:id":
    recordResult,
  "DELETE /workflows/:workflowId/versions/:versionId/source-study/facts/:id":
    recordResult,
  "GET /workflows/:workflowId/versions/:versionId/source-study/facts/:id/evidence/:index":
    evidence,
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces":
    z.object({ records: rows, provenance: record }),
  "POST /workflows/:workflowId/versions/:versionId/source-study/interfaces":
    recordResult,
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id":
    history,
  "PATCH /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id":
    recordResult,
  "DELETE /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id":
    recordResult,
  "GET /workflows/:workflowId/versions/:versionId/source-study/interfaces/:id/evidence/:index":
    evidence,
  "GET /workflows/:workflowId/versions/:versionId/stage-prompts/:stage":
    z.object({ guidance: list, stage: record }),
  "GET /workflows/:workflowId/versions/:versionId/plan": z.object({
    attestationReferences: list,
    confirmation: record.nullable(),
    confirmations: rows,
    currentVersionId: identity.nullable(),
    dossierHash: digest.nullable(),
    headVersionId: identity.nullable(),
    openFindings: rows,
    skeleton: record.nullable(),
    versions: rows,
  }),
  "POST /workflows/:workflowId/versions/:versionId/plan/preview": z.object({
    composition: record,
  }),
  "POST /workflows/:workflowId/versions/:versionId/plan/save": z.object({
    version: record,
  }),
  "GET /workflows/:workflowId/versions/:versionId/dossier": z.object({
    confirmation: record.nullable(),
    confirmations: rows,
    currentVersionId: identity.nullable(),
    handoff: record,
    headVersionId: identity.nullable(),
    versions: rows,
  }),
  "POST /workflows/:workflowId/versions/:versionId/dossier/preview": z.object({
    composition: record,
  }),
  "POST /workflows/:workflowId/versions/:versionId/dossier/compose": z.object({
    version: record,
  }),
  "GET /workflows/:workflowId/versions/:versionId/proposal": z.object({
    confirmation: record.nullable(),
    confirmations: rows,
    currentState: record.nullable(),
    jobs: rows,
    openFindings: rows,
    planVersionHash: digest.nullable(),
    proposal: record.nullable(),
  }),
  "POST /workflows/:workflowId/versions/:versionId/proposal/initialize":
    jobResult,
  "GET /workflows": z.object({ createGroups: rows, workflows: rows }),
  "POST /workflows": z.object({ version: identified, workflow: named }),
  "GET /workflows/:workflowId/versions": z.object({
    versions: z.array(identified),
  }),
  "POST /workflows/:workflowId/versions": z.object({
    version: identified,
    workflow: named,
  }),
  "GET /workflows/:workflowId/versions/:versionId/pins": z.object({
    pins: z.array(pin),
  }),
  "POST /workflows/:workflowId/versions/:versionId/pins": z.object({
    job: record,
    pin: record,
    pinsHash: digest,
  }),
  "GET /workflows/:workflowId": z.object({
    bindings: rows,
    capabilities: record,
    groupMembers: rows.optional(),
    groupName: text,
    versions: z.array(identified),
    workflow: named,
  }),
  "PATCH /workflows/:workflowId": z.object({ workflow: named }),
  "GET /workflows/:workflowId/versions/:versionId": z.object({
    capabilities: record,
    jobs: rows,
    pins: list,
    sourceCheck: record.nullable(),
    sourceGate: record.nullable(),
    sourceGateConfirmations: rows,
    sourceStudy: record,
    version: identified,
    workflow: named,
    workflowMapping: flag,
  }),
  "PATCH /workflows/:workflowId/versions/:versionId": z.object({
    label: record,
  }),
  "DELETE /workflows/:workflowId/versions/:versionId/pins/:id": z.object({
    job: record,
    pinsHash: digest,
    removed: flag,
  }),
  "GET /workflows/:workflowId/versions/:versionId/source-check": z.object({
    sourceCheck: record.nullable(),
  }),
  "GET /workflows/:workflowId/versions/:versionId/jobs": z.object({
    jobs: rows,
  }),
  "GET /skills": z.object({
    groups: list,
    handoffs: rows.optional(),
    limits: record,
    skills: rows,
  }),
  "GET /skills/:skillId": z.object({ skill: named }),
  "GET /skills/:skillId/versions": z.object({ versions: rows }),
  "GET /skills/:skillId/backlog": z.object({ items: rows }),
  "GET /skills/:skillId/diff": z.object({
    files: list,
    from: text,
    scripts: list,
    to: text,
  }),
  "GET /skills/:skillId/repositories": z.object({ repositories: rows }),
  "GET /skills/:skillId/versions/:versionHash": z.object({ version: record }),
  "GET /skills/:skillId/versions/:versionHash/files": z.object({
    binary: flag,
    bytes: count,
    content: text.nullable(),
    hash: digest,
    path: text,
    tooLarge: flag,
  }),
  "GET /skills/:skillId/versions/:versionHash/removal": z.object({
    action: text,
    referenced: flag,
  }),
  "GET /skills/:skillId/versions/:versionHash/download": binary,
  "GET /skills/:skillId/versions/:versionHash/effects": z.object({
    canReview: flag,
    contract: record,
    findings: list,
    hash: digest,
    history: list,
    inventory: rows,
    pendingReason: text.nullable(),
    review: record.nullable(),
    scripts: list,
    skillId: identity,
    skillName: text,
    uploadedBy: text,
    uploader: record,
    uploaderAvailable: flag,
  }),
  "GET /skills/:skillId/versions/:versionHash/effects/evidence": evidence,
  "GET /skill-effect-handoffs/:hash": z.object({
    confirmationHash: digest,
    confirmed: flag,
    count: count,
    nothingPending: flag,
    sets: rows,
    stale: flag,
  }),
  "POST /skills": z.object({ skill: named }),
  "POST /skills/:skillId/repositories": z.object({ repository: record }),
  "POST /skills/:skillId/versions": z.object({ version: record }),
  "POST /skills/:skillId/upload-preview": z.object({
    preview: record,
    diff: record.optional(),
  }),
  "POST /skills/:skillId/git-preview": previewResult,
  "PATCH /skills/:skillId/versions/:versionHash/label": z.object({
    version: record,
  }),
  "DELETE /skills/:skillId/versions/:versionHash": z.object({
    action: text,
    version: record.nullable(),
  }),
  "POST /skills/:skillId/versions/:versionHash/effects": effectReview,
  "POST /skills/:skillId/versions/:versionHash/effects/route": effectReview,
  "POST /skills/:skillId/versions/:versionHash/effects/clarify": effectReview,
  "POST /skills/:skillId/versions/:versionHash/effects/preview": previewResult,
  "POST /skills/:skillId/versions/:versionHash/effects/confirm": effectReview,
  "POST /skill-effect-handoffs/:hash/confirm": z.object({
    confirmationHash: digest,
    confirmed: flag,
    count: count,
    nothingPending: flag,
    sets: rows,
    stale: flag,
  }),
  "POST /skill-effect-handoffs/:hash/refresh": z.object({
    id: text,
    nothingPending: flag,
  }),
  "GET /audit-events": z.union([
    z.object({
      events: rows,
      nextCursor: text.nullable(),
      provenance: record.optional(),
    }),
    z.object({ schemaRevision: z.literal(1), telemetry: record, queues: rows }),
  ]),
  "GET /me": z.object({
    credential: record.optional(),
    person: identified,
    signOut: flag,
  }),
  "GET /me/questions": z.object({ questions: rows }),
  "GET /me/inbox": z.object({
    items: rows,
    nextCursor: text.nullable(),
    pendingCount: count,
    pendingGateCount: count,
    pendingQuestionCount: count,
    unreadCount: count,
  }),
  "GET /me/mcp": z.object({ capabilities: record, profiles: list }),
  "GET /publications": z.object({ workflows: rows }),
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId":
    draftResult,
  "DELETE /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId":
    z.object({ deleted: flag }),
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs": draftResult,
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/prompt":
    z.object({ job: draft, prompt: text, template: record }),
  "GET /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/assessment":
    z.object({ assessment: record }),
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/claim":
    z.object({
      assessment: record.optional(),
      contextBundle: record.optional(),
      files: list.optional(),
      instructions: text,
      job: draft,
      skills: rows.optional(),
    }),
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/submit":
    z.object({
      assessment: record.optional(),
      job: draft,
      message: text.optional(),
      savedDraft: record.optional(),
    }),
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/finish":
    z.object({ assessment: record.optional(), job: draft }),
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/renew":
    draftResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/release":
    draftResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/respond":
    z.object({ receipt: record }),
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review":
    draftResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/review-claim":
    draftResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reconcile-plan":
    z.object({
      plan: record,
      conflicts: list,
      combinedPlanHash: digest,
      reconciliation: record,
    }),
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/request-plan-repair":
    draftResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/return-plan":
    draftResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept-preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/accept":
    draftResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject-preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/drafting-jobs/:jobId/reject":
    draftResult,
  "GET /workflows/:workflowId/versions/:versionId/gates/sources": gateHistory,
  "POST /workflows/:workflowId/versions/:versionId/gates/sources/preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/gates/sources/commit":
    gateCommit,
  "GET /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId":
    gateHistory,
  "POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/gates/source-study/:recordId/commit":
    gateCommit,
  "GET /workflows/:workflowId/versions/:versionId/gates/dossier": gateHistory,
  "POST /workflows/:workflowId/versions/:versionId/gates/dossier/preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/gates/dossier/commit":
    gateCommit,
  "GET /workflows/:workflowId/versions/:versionId/gates/plan": gateHistory,
  "POST /workflows/:workflowId/versions/:versionId/gates/plan/preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/gates/plan/commit":
    gateCommit,
  "GET /workflows/:workflowId/versions/:versionId/gates/proposal": gateHistory,
  "POST /workflows/:workflowId/versions/:versionId/gates/proposal/preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/gates/proposal/commit":
    gateCommit,
  "GET /workflows/:workflowId/versions/:versionId/gates/generation":
    gateHistory,
  "POST /workflows/:workflowId/versions/:versionId/gates/generation/preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/gates/generation/commit":
    gateCommit,
  "GET /workflows/:workflowId/versions/:versionId/gates/workflow-build":
    gateHistory,
  "POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/preview":
    z.object({ plan: record.optional(), preview: record }),
  "POST /workflows/:workflowId/versions/:versionId/gates/workflow-build/commit":
    gateCommit,
  "GET /workflows/:workflowId/versions/:versionId/package/file": z.object({
    bytes: count,
    owner: text,
    path: text,
    text: text.nullable(),
  }),
  "GET /workflows/:workflowId/versions/:versionId/package/authoring": z.union([
    z.object({ finding: record }),
    z.object({
      current: flag,
      followUps: rows,
      jobs: rows,
      packageId: identity,
      readiness: record,
      mapped: flag.optional(),
      planRepairs: rows.optional(),
      receipts: rows.optional(),
      session: record.nullish(),
    }),
  ]),
  "GET /workflows/:workflowId/versions/:versionId/package/findings": z.object({
    conversation: rows,
    existingRepairs: list,
    findings: list,
    hash: digest,
    laneTargets: list,
    manualQuestions: list,
    observations: list,
    packageId: identity,
    pins: list,
    protocolHash: digest.nullable(),
    questions: rows,
    work: list,
  }),
  "POST /workflows/:workflowId/versions/:versionId/package/generate": jobResult,
  "POST /workflows/:workflowId/versions/:versionId/package/assemble-preview":
    previewResult,
  "POST /workflows/:workflowId/versions/:versionId/package/assemble": z.object({
    packageHash: digest,
    stateHash: digest,
  }),
  "POST /workflows/:workflowId/versions/:versionId/package/authoring-jobs":
    z.object({ jobs: rows }),
  "POST /workflows/:workflowId/versions/:versionId/package/findings": z.union([
    z.object({
      findingId: identity,
      questionId: identity.optional(),
      roundId: identity.optional(),
      workRevision: count.optional(),
    }),
    z.object({ jobIds: strings, waiting: list }),
  ]),
  "GET /workflows/:workflowId/versions/:versionId/working-dossier/job":
    z.object({
      chatAnswers: list,
      dossier: record,
      fields: record,
      findingResponses: list,
      instructions: text,
      pins: list,
      reviewUrl: text,
      reviewedAnswers: rows,
      schema: record,
      workflow: record,
      implementation: list.optional(),
    }),
  "POST /workflows/:workflowId/versions/:versionId/working-dossier/files":
    z.object({ files: list }),
  "GET /workflows/:workflowId/versions/:versionId/working-dossier/evidence":
    evidence,
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/preview":
    z.object({
      changes: list,
      hash: digest,
      note: text,
      pending: list,
      previewHash: digest,
      revision: count,
      skillId: identity,
    }),
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/save":
    z.object({
      hash: digest,
      pending: list.optional(),
      revision: count,
      saved: flag,
      skillId: identity,
      correctionId: identity.optional(),
    }),
  "POST /workflows/:workflowId/versions/:versionId/skill-effect-reviews/handoff":
    z.object({ handoffs: rows }),
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/questions/:questionId/prompt":
    z.object({
      answer: record.nullable(),
      answerRevision: count,
      prompt: text,
      question: record,
      questionId: identity,
      questionRevision: count,
      template: record,
      versionId: identity,
      workflow: record,
      workflowId: identity,
    }),
  "POST /workflows/:workflowId/versions/:versionId/questionnaire/concerns":
    z.object({ concern: record }),
  "GET /workflows/:workflowId/versions/:versionId/questionnaire/ledger":
    z.object({
      baselines: rows,
      changes: record.nullable(),
      handoff: record,
      sinceRound: text.nullable(),
    }),
  "GET /groups": z.object({ groups: list }),
  "GET /members": z.object({ members: rows }),
  "GET /invitations": z.object({ invitations: rows }),
  "GET /me/preferences": z.object({ preferences: record }),
  "GET /me/events": eventStream,
  "GET /search": z.object({ results: rows }),
  "PATCH /me/inbox/:itemId": z.object({ item: record }),
  "PUT /me/preferences": z.object({ preferences: record }),
  "GET /me/tokens": z.object({ tokens: rows }),
  "GET /me/tokens/workflow-roles": z.object({ workflows: rows }),
  "GET /me/robots": z.object({ missingSettings: list, robots: rows }),
  "GET /me/robot-routes": z.object({
    events: list,
    groups: list,
    routes: rows,
    workflows: rows,
  }),
  "GET /me/robot-deliveries": deliveries,
  "GET /me/notifications": z.object({ events: list, preferences: record }),
  "GET /admin/integrations": z.object({
    identity: record,
    invitationEmail: record,
    notifications: record,
  }),
  "GET /admin/robots": z.object({ robots: rows }),
  "GET /admin/prompt-templates": z.object({
    guardrails: text,
    templates: rows,
  }),
  "GET /admin/prompt-templates/:id": z.object({ template: record }),
  "GET /admin/prompt-templates/:id/history": z.object({
    history: list,
    template: record,
  }),
  "PUT /admin/prompt-templates/:id": z.object({ template: record }),
  "POST /admin/prompt-templates/:id/preview": z.object({
    confirmationHash: digest,
    template: record,
  }),
  "PUT /admin/robots/:id": z.object({ updated: flag }),
  "POST /me/tokens": z.object({ secret: text, token: record }),
  "POST /me/robots": robotResult,
  "POST /me/robots/:id/test": z.object({ deliveryId: identity }),
  "POST /me/robot-routes": z.object({ routes: rows }),
  "POST /bindings": z.object({ binding: record, invitationDelivery: record }),
  "POST /bindings/:id/invitation-email": z.object({
    invitationDelivery: record,
  }),
  "POST /groups": z.object({ group: record }),
  "DELETE /me/tokens/:id": z.object({ token: record }),
  "DELETE /me/robots/:id": removed,
  "DELETE /me/robot-routes/:id": removed,
  "DELETE /groups/:id": z.object({ deleted: flag }),
  "DELETE /bindings/:id": removed,
  "PUT /me/robots/:id": robotResult,
  "PUT /me/robot-routes/:id": z.object({ route: record }),
  "PUT /me/notifications": z.object({ preferences: record }),
  "PATCH /groups/:id": z.object({ group: record }),
  "PATCH /bindings/:id": z.object({ binding: record }),
  "GET /groups/:id/notifications/channel": channel,
  "GET /groups/:id/notifications/deliveries": deliveries,
  "PUT /groups/:id/notifications/channel": channelResult,
  "DELETE /groups/:id/notifications/channel": channelDeleted,
  "GET /workflows/:id/notifications/channel": channel,
  "GET /workflows/:id/notifications/deliveries": deliveries,
  "PUT /workflows/:id/notifications/channel": channelResult,
  "DELETE /workflows/:id/notifications/channel": channelDeleted,
  "GET /workflows/:id/notifications/waiting": z.object({ items: rows }),
  "POST /workflows/:id/notifications/remind": z.object({
    copy: record.nullable(),
    deliveryId: identity.nullable(),
    deliveryIds: z.array(identity).optional(),
    remindAfter: text.nullable(),
    reminder: record.nullable(),
  }),
} as const;
export function serviceResponse(method: string, path: string): z.ZodType {
  const key = method + " " + path;
  if (!Object.hasOwn(serviceResponses, key))
    throw new Error("Missing response contract for " + key);
  return serviceResponses[key as keyof typeof serviceResponses];
}
