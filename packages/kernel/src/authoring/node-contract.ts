import type { NodeProtocol, WorkflowProtocol } from "../types.js";
import { nodeSkillName, slug } from "../workflow/name.js";
import { packageRelativePath } from "../util.js";

export function guidanceNodePath(
  workflow: WorkflowProtocol,
  node: NodeProtocol,
): string {
  return `${nodeSkillName(workflow, node.id)}/SKILL.md`;
}

export function guidanceNodeForPath(
  workflow: WorkflowProtocol,
  documentPath: string,
): NodeProtocol | undefined {
  const path = packageRelativePath(documentPath);
  const exact = workflow.nodes.find(
    (node) => path === guidanceNodePath(workflow, node),
  );
  if (exact) return exact.disabled ? undefined : exact;
  if (workflow.nodeSkillPrefix !== undefined) return undefined;
  const legacy = workflow.nodes.filter(
    (node) =>
      !node.disabled && path.endsWith(`-${slug(node.id) || "node"}/SKILL.md`),
  );
  return legacy.length === 1 ? legacy[0] : undefined;
}

export function nodeContractMarkdown(
  workflow: WorkflowProtocol,
  node: NodeProtocol,
): string {
  const lines: string[] = [];
  for (const binding of node.requiredSkillCalls) {
    lines.push(
      `- Required Skill Call: \`${binding.skill}\` (operation ${binding.operation}, scope ${binding.scope}, enforcement ${binding.enforcement}).`,
    );
  }
  for (const schemaId of node.outputSchemas) {
    const schema = workflow.outputSchemas.find(
      (entry) => entry.id === schemaId,
    );
    if (!schema)
      throw new Error(`Missing Output Schema ${schemaId} for Node ${node.id}`);
    const required = [...schema.artifacts, ...schema.evidence]
      .filter((entry) => entry.required)
      .map((entry) => `\`${entry.id}\``);
    lines.push(
      `- Output Schema: \`${schema.id}\`.${required.length ? " Required: " + required.join(", ") + "." : ""}`,
    );
    for (const artifact of schema.artifacts.filter(
      (entry) => entry.lifetime !== undefined,
    )) {
      lines.push(
        `  - Bind \`${schema.id}.${artifact.id}\` to its exact accepted artifact version, content hash and producer identity (Run, Node and Attempt).`,
      );
    }
  }
  for (const guard of node.guardrails) {
    const verifier = guard.verification;
    const kinds = verifier && [verifier.kind].flat().join(", ");
    lines.push(
      `- Guardrail: \`${guard.id}\`.${verifier ? ` Verify with role \`${verifier.role}\` and kind ${kinds} during the affected Run action.` : ""}`,
    );
  }
  return lines.length ? ["### Workflow contract", "", ...lines].join("\n") : "";
}
