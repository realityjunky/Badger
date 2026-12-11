import { effectiveWorkflowRoles } from "../workflow-access.js";
import { isAdministrator, type Access } from "../authorization.js";
import type { Queryable } from "../database/database.js";
import type { Person } from "../people.js";

/** Shared by questionnaire views and the MCP's discovery endpoint. */
export async function questionnaireCapabilities(
  database: Queryable,
  access: Access,
  person: Person,
  workflowId: string | null,
) {
  const roles = await effectiveWorkflowRoles(
    database,
    access,
    person,
    workflowId,
  );
  const administrator = isAdministrator(access);
  const expertScope =
    access.tokenScopes === undefined ||
    access.tokenScopes.includes("expert") ||
    access.tokenScopes.includes("engineer");
  const compose =
    (administrator || roles.has("Engineer")) &&
    (access.tokenScopes === undefined ||
      access.tokenScopes.includes("engineer"));
  return {
    compose,
    reviewSuggestions:
      access.tokenScopes === undefined &&
      (administrator || roles.has("Engineer") || roles.has("Field expert")),
    answer:
      expertScope &&
      (roles.has("Field expert") ||
        roles.has("Workflow owner") ||
        roles.has("Engineer")),
    comment:
      (administrator || [...roles].some((role) => role !== "Observer")) &&
      (access.tokenScopes === undefined ||
        access.tokenScopes.includes("expert") ||
        access.tokenScopes.includes("engineer")),
    raiseConcern: expertScope && (administrator || roles.has("Field expert")),
    resolveConcern: compose && access.tokenScopes === undefined,
    resolve: compose && access.tokenScopes === undefined,
    acknowledge:
      access.tokenScopes === undefined &&
      (roles.has("Field expert") ||
        roles.has("Workflow owner") ||
        roles.has("Engineer")),
  };
}
