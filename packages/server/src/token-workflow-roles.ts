import type { Queryable } from "./database/database.js";
import { WORKFLOW_ROLES, type WorkflowRole } from "./workflow-access.js";
import { RequestError, objectInput } from "./http/errors.js";

export interface TokenWorkflowRole {
  workflowId: string;
  roles: WorkflowRole[];
}

export async function availableTokenRoles(
  db: Queryable,
  personId: string,
  administrator: boolean,
) {
  const result = await db.query<
    TokenWorkflowRole & {
      workflowName: string;
      groupId: string;
      groupName: string;
    }
  >(
    `select w.id as "workflowId", w.name as "workflowName", g.id as "groupId", g.name as "groupName",
      case when $2 then $3::text[] else coalesce(array_agg(distinct b.role order by b.role) filter (where b.role is not null), array[]::text[]) end as roles
      from workflows w join groups g on g.id=w.group_id
      left join role_bindings b on b.workflow_id=w.id and b.person_id=$1
      where $2::boolean or b.id is not null
      group by w.id, w.name, g.id, g.name order by g.name,w.name,w.id`,
    [personId, administrator, WORKFLOW_ROLES],
  );
  return result.rows;
}

export function parseTokenRoles(value: unknown): TokenWorkflowRole[] | null {
  if (value === undefined) return null;
  if (!Array.isArray(value) || value.length === 0)
    throw new RequestError(400, "Select at least one workflow and role");
  const seen = new Set<string>();
  return value.map((entry: unknown) => {
    const { workflowId, roles, ...extra } = objectInput(entry);
    if (
      Object.keys(extra).length ||
      typeof workflowId !== "string" ||
      !workflowId ||
      seen.has(workflowId) ||
      !Array.isArray(roles) ||
      !roles.length ||
      roles.length > WORKFLOW_ROLES.length ||
      !roles.every((role) => WORKFLOW_ROLES.includes(role)) ||
      new Set(roles).size !== roles.length
    )
      throw new RequestError(400, "Select distinct workflows and roles");
    seen.add(workflowId);
    return { workflowId, roles };
  });
}

export function effectiveTokenRoles(
  available: Awaited<ReturnType<typeof availableTokenRoles>>,
  selected: readonly TokenWorkflowRole[],
) {
  const byId = new Map(selected.map((item) => [item.workflowId, item.roles]));
  return available.flatMap((grant) => {
    const roles = grant.roles.filter((role) =>
      byId.get(grant.workflowId)?.includes(role),
    );
    return roles.length ? [{ ...grant, roles }] : [];
  });
}
