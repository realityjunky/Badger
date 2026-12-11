import {
  isAdministrator,
  mayManageGroup,
  visibleGroups,
  type Access,
} from "../authorization.js";
import type { Queryable } from "../database/database.js";
import type { Person } from "../people.js";

/** What one person may do with one Group's Skill library. */
export interface SkillGroupPermission {
  id: string;
  name: string;
  canUpload: boolean;
  canCreateSkill: boolean;
  canRemoveVersion: boolean;
}

/**
 * The Groups whose Skills a person reads: those their Group bindings show
 * them, and the exact Group of each workflow where they hold a role. An
 * Engineer or Field expert there uploads and creates entries; a Group lead
 * creates entries; an Administrator does both everywhere.
 */
export async function skillGroupPermissions(
  database: Queryable,
  access: Access,
  person: Person,
): Promise<SkillGroupPermission[]> {
  const visible = await visibleGroups(database, access, person);
  const contributorRoles = [
    ...(access.tokenScopes === undefined ||
    access.tokenScopes.includes("engineer")
      ? ["Engineer"]
      : []),
    ...(access.tokenScopes === undefined ||
    access.tokenScopes.includes("expert")
      ? ["Field expert"]
      : []),
  ];
  if (access.tokenWorkflowRoles) {
    const groups = new Map<string, SkillGroupPermission>();
    for (const grant of access.tokenWorkflowRoles) {
      const canUpload =
        !!groups.get(grant.groupId)?.canUpload ||
        grant.roles.some((role) => contributorRoles.includes(role));
      groups.set(grant.groupId, {
        id: grant.groupId,
        name: grant.groupName,
        canUpload,
        canCreateSkill: canUpload,
        canRemoveVersion: false,
      });
    }
    return [...groups.values()];
  }
  const rows = await database.query<{
    id: string;
    name: string;
    may_upload: boolean;
  }>(
    `select g.id, g.name,
            exists (select 1 from role_bindings b
                      join workflows w on w.id = b.workflow_id
                     where b.scope_type = 'workflow' and w.group_id = g.id
                       and b.person_id = $3
                       and b.role = any($4::text[])) as may_upload
       from groups g
      where $1::boolean or g.id = any($2::text[])
         or exists (select 1 from role_bindings b
                      join workflows w on w.id = b.workflow_id
                     where b.scope_type = 'workflow' and w.group_id = g.id
                       and b.person_id = $3)
      order by g.name, g.id`,
    [
      visible.everything,
      visible.everything ? [] : [...visible.groupIds],
      person.id,
      contributorRoles,
    ],
  );
  const administrator = isAdministrator(access);
  return Promise.all(
    rows.rows.map(async (row) => {
      const canUpload =
        (administrator && contributorRoles.length > 0) || row.may_upload;
      const canManage =
        access.tokenScopes === undefined &&
        (await mayManageGroup(database, access, person, row.id));
      return {
        id: row.id,
        name: row.name,
        canUpload,
        canCreateSkill: canUpload || canManage,
        canRemoveVersion: canManage,
      };
    }),
  );
}
