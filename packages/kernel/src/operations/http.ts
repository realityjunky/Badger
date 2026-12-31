import { z } from "zod";
import { serviceResponse } from "../service-responses.js";
import { workflowRuntimeSchemas } from "../workflow-runtime/schema.js";
import {
  negotiateWorkflowRuntimeContract,
  workflowRuntimeContractOffer,
} from "../workflow-runtime/wire.js";
import { agentOperations } from "./agent.js";
import {
  contract,
  continuation,
  envelope,
  execution,
  hash,
  id,
  projection,
  publication,
  recordIdentity,
  result,
  runLimits,
  type OperationAdapter,
  type OperationConfirmation,
  type OperationContract,
  type OperationInventoryEntry,
  type OperationReplay,
} from "./contract.js";
import {
  dashboardRecords,
  jobResult,
  signOff,
  signOffPreview,
} from "./dashboard.js";
import { hostOperations } from "./host.js";
import { runtimeOperations } from "./runtime.js";
import { scriptOperations } from "./script.js";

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
  contract(
    "cli.create",
    "kernel",
    envelope,
    result,
    "local-project",
    "none",
    "read",
    ["cli"],
  ),
  ...["next", "status"].map((name) =>
    contract(
      "cli.create." + name,
      "kernel",
      envelope,
      result,
      "local-project",
      "none",
      "read",
      ["cli"],
    ),
  ),
  ...["evaluate", "start", "authoring"].map((name) =>
    contract(
      "cli.create." + name,
      "kernel",
      envelope,
      result,
      "local-project",
      "none",
      "no-automatic-retry",
      ["cli"],
    ),
  ),
  ...[
    "plan",
    "scaffold",
    "record",
    "assemble",
    "approve",
    "publish",
    "install",
  ].map((name) =>
    contract(
      "cli.create." + name,
      "kernel",
      envelope,
      result,
      "local-project",
      "explicit",
      "no-automatic-retry",
      ["cli"],
    ),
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
