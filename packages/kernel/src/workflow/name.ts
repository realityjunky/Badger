import type { WorkflowMapContract } from "../factory/workflow-map.js";
import type { SkillCandidate, WorkflowProtocol } from "../types.js";

/** The workflow name accepted by both the kernel and its service adapters. */
export function isWorkflowName(value: unknown): value is string {
  return typeof value === "string" && /^[a-z][a-z0-9-]{1,63}$/u.test(value);
}

export function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/gu, "-")
    .replace(/^-+|-+$/gu, "");
}

export const NODE_SKILL_NAME_LIMIT = 64;
export const nodeSkillPrefixSchema = {
  type: "string",
  pattern: "^[a-z][a-z0-9]*(?:-[a-z0-9]+)*$",
  maxLength: NODE_SKILL_NAME_LIMIT - 2,
} as const;

const prefixPattern = new RegExp(nodeSkillPrefixSchema.pattern, "u");
export function isNodeSkillPrefix(value: unknown): value is string {
  return (
    typeof value === "string" &&
    value.length <= nodeSkillPrefixSchema.maxLength &&
    prefixPattern.test(value)
  );
}
type SkillNaming = { name: string; nodeSkillPrefix?: string };

export function nodeSkillName(workflow: SkillNaming, nodeId: string): string {
  return `${slug(workflow.nodeSkillPrefix ?? workflow.name) || "workflow"}-${slug(nodeId) || "node"}`;
}

export function checkNodeSkillNames(
  workflow: SkillNaming,
  activeNodeIds: readonly string[],
  sources: readonly string[],
) {
  const prefix = workflow.nodeSkillPrefix;
  const names: string[] = [];
  const problems: string[] = [];
  if (prefix !== undefined && !isNodeSkillPrefix(prefix)) {
    problems.push(
      `nodeSkillPrefix must start with a lowercase letter and use lowercase letters, digits and single internal hyphens (up to ${nodeSkillPrefixSchema.maxLength} characters).`,
    );
    return { names, problems };
  }
  const reserved = new Set(
    [workflow.name, ...sources].map((name) => name.toLowerCase()),
  );
  let collision: string | undefined;
  for (const id of activeNodeIds) {
    const name = nodeSkillName(workflow, id);
    if (name.length > NODE_SKILL_NAME_LIMIT) {
      problems.push(
        `Node Skill ${name} exceeds ${NODE_SKILL_NAME_LIMIT} characters. Shorten nodeSkillPrefix or the Node ID ${id}.`,
      );
    }
    if (reserved.has(name)) {
      collision ??= name;
      problems.push(
        `Node Skill ${name} conflicts with another Skill in the package. Change nodeSkillPrefix or the Node ID ${id}.`,
      );
    }
    reserved.add(name);
    names.push(name);
  }
  return { names, problems, collision };
}

export function packageNodeSkillProblems(
  protocol: WorkflowProtocol,
  candidates: readonly SkillCandidate[],
) {
  return checkNodeSkillNames(
    protocol,
    protocol.nodes.filter((node) => !node.disabled).map((node) => node.id),
    candidates.map((candidate) => candidate.name),
  ).problems;
}

export function previewNodeSkillNames(
  name: string,
  contract: WorkflowMapContract,
  sources: readonly string[],
) {
  const ids = Object.entries(contract.nodes)
    .filter(
      ([id, node]) => !(contract.patches?.[id]?.disabled ?? node?.disabled),
    )
    .map(([id]) => id);
  const { names, collision } = checkNodeSkillNames(
    { name, nodeSkillPrefix: contract.nodeSkillPrefix },
    ids,
    sources,
  );
  const longest = names.reduce(
    (current, candidate) =>
      current.length >= candidate.length ? current : candidate,
    "",
  );
  return { longest, collision };
}
