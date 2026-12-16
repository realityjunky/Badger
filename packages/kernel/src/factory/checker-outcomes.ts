import type { WorkflowProtocol, WorkflowTransition } from "../types.js";
import { createCompletionPlan } from "../workflow-runtime/completion.js";
import {
  resolveWorkflowTransition,
  transitionsFrom,
} from "../workflow-runtime/routing.js";
import { validateWorkflowVerificationRequirement } from "../workflow-runtime/verification-receipts.js";

export function checkerCases(protocol: WorkflowProtocol) {
  return protocol.nodes
    .filter((node) => !node.disabled)
    .flatMap((node) =>
      node.guardrails.flatMap((guard) => {
        const checker = guard.verification?.localChecker;
        if (!checker) return [];
        const requirementId = guard.verification?.id ?? guard.id;
        return (checker.outcomes ?? []).map((outcome) => ({
          nodeId: node.id,
          requirementId,
          outcome,
          checker,
        }));
      }),
    );
}

export function checkerEvidenceProblems(protocol: WorkflowProtocol): string[] {
  const problems: string[] = [];
  for (const node of protocol.nodes) {
    if (node.disabled) continue;
    const guards = node.guardrails.filter((guard) => guard.verification);
    const guard = guards.find((item) => item.verification?.localChecker);
    const checker = guard?.verification?.localChecker;
    if (!guard || !checker) continue;
    const label = `Node ${node.id}, checker ${guard.verification?.id ?? guard.id}`;
    validateWorkflowVerificationRequirement(guard.verification, label);
    if (guards.length !== 1 || node.kind === "decision") {
      problems.push(
        `${label} cannot submit multiple verification requirements or a Decision through the local checker adapter`,
      );
      continue;
    }
    const plan = createCompletionPlan(node);
    const required = [
      ...plan.guardrails.filter(
        (key) => key !== `guardrail:${node.id}.${guard.id}`,
      ),
      ...plan.requiredSkillCalls,
      ...plan.enforcedAugmentations,
    ];
    const evidence = new Map(required.map((key) => [key, true]));
    const artifacts = new Map<string, boolean>();
    for (const id of plan.outputSchemas) {
      const schema = protocol.outputSchemas.find((item) => item.id === id);
      if (!schema) problems.push(`${label} has no Output Schema ${id}`);
      for (const field of schema?.evidence ?? [])
        evidence.set(`${id}.${field.id}`, field.required);
      for (const field of schema?.artifacts ?? [])
        artifacts.set(`${id}.${field.id}`, field.required);
    }
    const check = (
      id: string,
      fields: Map<string, boolean>,
      declared: string[],
    ) => {
      for (const [key, mandatory] of fields)
        if (mandatory && !declared.includes(key))
          problems.push(`${label}, outcome ${id} has no producer for ${key}`);
      for (const key of declared)
        if (!fields.has(key))
          problems.push(
            `${label}, outcome ${id} declares unknown output ${key}`,
          );
    };
    if (!checker.outcomes) {
      problems.push(
        `${label} has no outcome declarations or execution fixtures`,
      );
      check("(undeclared)", evidence, []);
      check("(undeclared)", artifacts, []);
      continue;
    }
    const covered = new Set<WorkflowTransition>();
    const isCheckpoint = (edge: WorkflowTransition) => {
      const rule = node.returnCheckpoint;
      return (
        rule &&
        edge.to === rule.gate &&
        typeof edge.when === "object" &&
        "field" in edge.when &&
        edge.when.field === rule.when.field &&
        edge.when.equals === rule.when.equals
      );
    };
    for (const outcome of checker.outcomes) {
      check(outcome.id, evidence, outcome.evidence);
      check(outcome.id, artifacts, outcome.artifacts);
      try {
        const { next, transition } = resolveWorkflowTransition(
          protocol,
          node.id,
          {
            actionId: node.id,
            status: "succeeded",
            summary: outcome.id,
            routing: outcome.routing,
          },
        );
        if (next !== outcome.next || isCheckpoint(transition))
          problems.push(
            `${label}, outcome ${outcome.id} cannot reach the declared checker destination ${outcome.next}`,
          );
        else covered.add(transition);
      } catch (error) {
        problems.push(
          `${label}, outcome ${outcome.id}: ${(error as Error).message}`,
        );
      }
    }
    for (const edge of transitionsFrom(protocol, node.id))
      if (!covered.has(edge) && !isCheckpoint(edge))
        problems.push(
          `${label} has no outcome for route ${JSON.stringify(edge.when ?? "default")} to ${edge.to ?? "terminal"}`,
        );
  }
  return problems;
}
