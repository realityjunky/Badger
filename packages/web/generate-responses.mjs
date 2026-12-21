import { readFileSync, writeFileSync } from "node:fs";
import { format } from "prettier";
import {
  apiOperations,
  runRoutes,
  workflowRoutes,
  dashboardRecords,
  serviceResponses,
} from "@realityjunky/badger/operations";

const source = new URL("./src/api/responses.ts", import.meta.url);
const named = new Map([
  [runRoutes.mine, "{runs:Run[]}"],
  [runRoutes.workflow, "{runs:Run[]}"],
  [runRoutes.detail, "{run:Run}"],
  [runRoutes.binding, "{run:Run;proofHash?:string}"],
  [runRoutes.register, "{run:Run}"],
  [
    runRoutes.flow,
    "{nodes:{id:string;label:string}[];edges:{from:string;to:string;label:string}[]}",
  ],
  [runRoutes.events, "{lastSequence:number}"],
  [runRoutes.gates, "{gates:RunGate[]}"],
  [runRoutes.answer, '{answer:NonNullable<RunGate["answer"]>}'],
  [runRoutes.preview, "{preview:RunDecisionPreview}"],
  [workflowRoutes.jobs, "{jobs:AnyDraftingJob[]}"],
  [workflowRoutes.review, "ReviewView"],
  [workflowRoutes.publications, "{publications:PublishedPackage[]}"],
  [workflowRoutes.published, "PublishedPackageRead"],
  [workflowRoutes.evaluations, "EvaluationsView"],
  [workflowRoutes.questionnaire, "QuestionnaireView"],
  [workflowRoutes.dossier, "WorkingDossierView"],
  [workflowRoutes.editDossier, "WorkingDossierView"],
]);
const bySchema = new Map([
  [dashboardRecords.package, "PackageView"],
  [dashboardRecords.signOffPreview, "{preview:GatePreview}"],
  [dashboardRecords.signOff, "{confirmation:GateConfirmation}"],
  [dashboardRecords.jobResult, "{job:WorkflowJob}"],
]);
const lines = [];
const keys = new Set();
const remaining = new Set(Object.keys(serviceResponses));
const routeKey = (route) => route.method + " " + route.path;
const keysFor = (routes) =>
  Object.fromEntries(
    Object.entries(routes).map(([name, route]) => [name, routeKey(route)]),
  );
const releaseKeys = Object.fromEntries(
  apiOperations
    .filter(
      (operation) =>
        operation.output === dashboardRecords.signOffPreview ||
        operation.output === dashboardRecords.signOff,
    )
    .map((operation) => [
      operation.path.split("/").at(-1),
      routeKey(operation),
    ]),
);
for (const operation of apiOperations) {
  const key = routeKey(operation);
  if (keys.has(key)) throw Error("Duplicate operation " + key);
  keys.add(key);
  if (serviceResponses[key] === operation.output) remaining.delete(key);
  if (!operation.output.safeParse || operation.output.safeParse({}).success)
    throw Error("Missing response schema for " + key);
  const type =
    named.get(operation) ??
    bySchema.get(operation.output) ??
    (Object.hasOwn(serviceResponses, key)
      ? "RecordFor<" + JSON.stringify(key) + ">"
      : undefined);
  if (!type) throw Error("Missing response type for " + key);
  lines.push(JSON.stringify(key) + ":" + type + ";");
}
if (remaining.size)
  throw Error("Unregistered service responses " + [...remaining].join(", "));
const contents = await format(
  [
    'import type {serviceResponses} from "@realityjunky/badger/operations";',
    'import type {WorkingDossierView} from "@realityjunky/badger";',
    'import type {RunDecisionPreview} from "@realityjunky/badger/workflow-runtime";',
    'import type {Run,RunGate} from "./runs.js";',
    'import type {AnyDraftingJob} from "./drafting-jobs.js";',
    'import type {GatePreview,GateConfirmation,WorkflowJob} from "./workflows.js";',
    'import type {ReviewView,PublishedPackage,PublishedPackageRead} from "./publications.js";',
    'import type {EvaluationsView} from "./evaluations.js";',
    'import type {QuestionnaireView} from "./questionnaire.js";',
    'import type {PackageView} from "./packages.js";',
    'type RecordFor<Key extends keyof typeof serviceResponses>=(typeof serviceResponses)[Key]["_output"];',
    "export interface DashboardResponses {",
    ...lines.sort(),
    "}",
    "export const endpoints=" +
      JSON.stringify({
        runs: keysFor(runRoutes),
        workflows: keysFor(workflowRoutes),
        release: releaseKeys,
      }) +
      " as const;",
  ].join("\n"),
  { parser: "typescript" },
);
if (process.argv.includes("--check")) {
  if (readFileSync(source, "utf8") !== contents)
    throw Error("Regenerate dashboard responses after changing the registry");
} else writeFileSync(source, contents);
console.log(lines.length + " operations");
