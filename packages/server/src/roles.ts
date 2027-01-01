/**
 * The role and scope vocabulary shared across layers. Identity credentials
 * carry token scopes and workflow roles, authorization and bindings compare
 * organization, group, and workflow roles, and tokens parse them; keeping the
 * words in one leaf module lets every layer name the same values without
 * importing the module that enforces them.
 */

export type OrganizationRole = "Administrator" | "Auditor";
export type GroupRole = "Group lead" | "Member";
export type ScopeType = "organization" | "group" | "workflow";

export const ORGANIZATION_ROLES: readonly OrganizationRole[] = [
  "Administrator",
  "Auditor",
];
export const GROUP_ROLES: readonly GroupRole[] = ["Group lead", "Member"];

export function isOrganizationRole(value: string): value is OrganizationRole {
  return (ORGANIZATION_ROLES as readonly string[]).includes(value);
}

export function isGroupRole(value: string): value is GroupRole {
  return (GROUP_ROLES as readonly string[]).includes(value);
}

/**
 * The records a person may read: everything, or only those of the listed
 * groups. The Organization's own bindings are in view only with everything.
 */
export type Visibility =
  | { everything: true }
  | {
      everything: false;
      groupIds: ReadonlySet<string>;
      workflowGroupIds?: ReadonlySet<string>;
    };

export const WORKFLOW_ROLES = [
  "Workflow owner",
  "Engineer",
  "Field expert",
  "Operator",
  "Observer",
] as const;
export type WorkflowRole = (typeof WORKFLOW_ROLES)[number];

export function isWorkflowRole(value: string): value is WorkflowRole {
  return (WORKFLOW_ROLES as readonly string[]).includes(value);
}

export const TOKEN_SCOPES = ["engineer", "expert", "operator"] as const;
export type TokenScope = (typeof TOKEN_SCOPES)[number];

export interface TokenWorkflowRole {
  workflowId: string;
  roles: WorkflowRole[];
}
