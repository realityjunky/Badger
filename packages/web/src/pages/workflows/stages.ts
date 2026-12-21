import {
  workflowRoutes,
  runRoutes,
  httpOperations,
} from "@realityjunky/badger/operations";
import type { MessageId } from "../../i18n/catalog.js";
type Operation = (typeof httpOperations)[number];
function stage(
  id: string,
  title: MessageId,
  read: Operation,
  actions: readonly Operation[],
  aliases: readonly string[] = [],
  parent?: string,
) {
  return {
    id,
    title,
    read,
    actions,
    aliases,
    parent,
    route: "#" + id,
    permission: read.permission,
    capability: read.capability,
    confirmations: actions.map((action) => action.confirmation),
    refresh: "reload" as const,
    project: (record: {
      readiness?: unknown;
      openFindings?: readonly unknown[];
    }) => ({
      readiness: record.readiness,
      findings: record.openFindings ?? [],
    }),
  };
}
function required(suffix: string, method = "GET") {
  const route = httpOperations.find(
    (operation) =>
      operation.method === method &&
      operation.path === "/workflows/:workflowId/versions/:versionId" + suffix,
  );
  if (!route) throw new Error("Missing stage dependency " + suffix);
  return route;
}
export const stages = [
  stage("sources", "workflow.sources", required("/gates/sources"), []),
  stage("mapping", "mapping.title", workflowRoutes.dossier, [
    workflowRoutes.editDossier,
  ]),
  stage(
    "release",
    "mapping.release",
    workflowRoutes.review,
    [workflowRoutes.evaluate],
    ["evaluation", "plan-proposal"],
  ),
  stage(
    "source-study",
    "stage.sourceStudy",
    required("/source-study"),
    [],
    [],
    "mapping",
  ),
  stage(
    "dossier",
    "dossier.title",
    workflowRoutes.dossier,
    [workflowRoutes.editDossier],
    [],
    "mapping",
  ),
  stage(
    "plan",
    "stage.planProposal",
    required("/plan"),
    [],
    ["proposal"],
    "release",
  ),
  stage(
    "package",
    "package.title",
    required("/package"),
    [workflowRoutes.jobs],
    [],
    "release",
  ),
  stage(
    "review-publication",
    "publication.title",
    workflowRoutes.review,
    [required("/review/approve", "POST"), required("/review/publish", "POST")],
    [],
    "release",
  ),
  stage("runs", "nav.runs", runRoutes.workflow, [
    runRoutes.preview,
    runRoutes.answer,
  ]),
];
export function stageOrder(id: string) {
  const index = stages.findIndex((entry) => entry.id === id);
  return index < 0 ? stages.length : index;
}
export function stageTab(id: string, mapped: boolean) {
  const entry = stages.find(
    (item) => item.id === id || item.aliases.includes(id),
  );
  if (!entry || (!mapped && entry.id === "release")) return id;
  return mapped && entry.parent ? entry.parent : entry.id;
}
