import type {
  NodeProtocol,
  WorkflowCheckerOutcome,
  WorkflowEvidenceBinding,
  WorkflowProtocol,
  WorkflowTransition,
} from "../types.js";
import { createCompletionPlan } from "../workflow-runtime/completion.js";
import {
  resolveWorkflowTransition,
  transitionsFrom,
} from "../workflow-runtime/routing.js";
import { validateWorkflowVerificationRequirement } from "../workflow-runtime/verification-receipts.js";

function outcomeBindings(
  node: NodeProtocol,
  guardId: string,
  outcome: WorkflowCheckerOutcome,
): WorkflowEvidenceBinding[] {
  const plan = createCompletionPlan(node);
  const bindings: WorkflowEvidenceBinding[] = [
    {
      field: `guardrail:${node.id}.${guardId}`,
      producer: "WorkflowRuntime",
      channel: "verification",
    },
  ];
  for (const field of outcome.evidence) {
    const channel = plan.guardrails.includes(field)
      ? "guardrails"
      : plan.enforcedAugmentations.includes(field)
        ? "augmentations"
        : plan.requiredSkillCalls.includes(field)
          ? "requiredSkillCalls"
          : "schemaEvidence";
    bindings.push({
      field,
      producer: "checker",
      channel: "evidence." + channel,
    });
  }
  for (const field of outcome.artifacts)
    bindings.push({ field, producer: "checker", channel: "artifacts" });
  for (const field of Object.keys(outcome.routing ?? {}))
    bindings.push({ field, producer: "checker", channel: "routing" });
  for (const approval of node.approvalRequirements ?? [])
    bindings.push({
      field: approval.decisionId,
      producer: "Operator",
      channel: "decisionReceipts",
    });
  const scope = node.guardrails.find((guard) => guard.id === guardId)
    ?.verification?.scope;
  for (const kind of ["evidence", "artifacts"] as const) {
    for (const item of scope?.[kind] ?? []) {
      if (item.required)
        bindings.push({
          field: item.id,
          producer:
            kind === "artifacts" &&
            outcome.artifacts.some(
              (id) => id === item.id || id.endsWith("." + item.id),
            )
              ? "WorkflowRuntime"
              : "prior-completion",
          channel: "verification.scope." + kind,
        });
    }
  }
  return bindings;
}

function priorSchemas(protocol: WorkflowProtocol, target: string) {
  const producers = new Set<string>();
  const start = protocol.nodes.find((node) => !node.disabled);
  const reachable = new Set(start ? [start.id] : []);
  const ancestors = new Set([target]);
  const outcomes = protocol.nodes
    .filter((node) => !node.disabled && node.id !== target)
    .flatMap((node) => transitionsFrom(protocol, node.id));
  for (const nodeId of reachable)
    for (const edge of outcomes)
      if (edge.from === nodeId && edge.to) reachable.add(edge.to);
  for (const nodeId of ancestors)
    for (const edge of outcomes)
      if (edge.to === nodeId) ancestors.add(edge.from);
  for (const node of protocol.nodes) {
    if (node.id !== target && reachable.has(node.id) && ancestors.has(node.id))
      for (const schema of node.outputSchemas) producers.add(schema);
  }
  return producers;
}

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
          bindings: outcomeBindings(node, guard.id, outcome),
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
    if (
      new Set(node.guardrails.map(({ id }) => id)).size !==
      node.guardrails.length
    )
      problems.push(`${label} has duplicate guardrail IDs`);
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
    const scope = guard.verification?.scope;
    const scopeProblems: string[] = [];
    const outputRoots = new Set(
      protocol.outputSchemas
        .filter((schema) => plan.outputSchemas.includes(schema.id))
        .flatMap((schema) =>
          schema.artifacts.flatMap((artifact) =>
            artifact.root ? [artifact.root] : [],
          ),
        ),
    );
    if (
      checker.resultArgument &&
      (Object.hasOwn(checker.parameters ?? {}, checker.resultArgument) ||
        outputRoots.has(checker.resultArgument))
    )
      scopeProblems.push(
        `cannot receive native result ${checker.resultArgument} because a parameter or bound root replaces it`,
      );
    if (scope) {
      const prior = priorSchemas(protocol, node.id);
      for (const kind of ["artifacts", "evidence"] as const) {
        const fields = protocol.outputSchemas.flatMap((schema) =>
          schema[kind].map((item) => ({
            id: schema.id + "." + item.id,
            shortId: item.id,
            schema: schema.id,
          })),
        );
        for (const entry of scope[kind] ?? []) {
          const exact = fields.filter((field) => field.id === entry.id);
          const matches = exact.length
            ? exact
            : fields.filter((field) => field.shortId === entry.id);
          if (matches.length !== 1) {
            scopeProblems.push(
              `cannot resolve verification scope ${kind} field ${entry.id}`,
            );
            continue;
          }
          if (!entry.required) continue;
          const field = matches[0];
          if (
            kind === "artifacts" &&
            !protocol.capabilities?.features.includes("versioned-artifacts")
          )
            scopeProblems.push(
              `needs versioned artifacts for verification scope ${field.id}`,
            );
          if (kind === "artifacts" && artifacts.has(field.id))
            artifacts.set(field.id, true);
          else if (!prior.has(field.schema))
            scopeProblems.push(
              `has no prior producer for verification scope ${field.id}`,
            );
        }
      }
    }
    for (const problem of scopeProblems)
      for (const outcome of checker.outcomes ?? [{ id: "(undeclared)" }])
        problems.push(`${label}, outcome ${outcome.id} ${problem}`);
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
