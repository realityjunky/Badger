import type { NodeTemplate, WorkflowInput } from "../../src/types.js";
const machine = (id: string, file = false): NodeTemplate => ({
  id,
  label: id,
  kind: "action",
  responsibility: id,
  operations: [],
  guardrails: [],
  implementation: { skill: "phase-test", scope: "main", operation: "default" },
  outputSchemas: file ? [id] : [],
});
function gate(id: string, scope: string[], next: string): NodeTemplate {
  return {
    ...machine(id),
    kind: "decision",
    decision: {
      id,
      question: "Proceed?",
      choices: [
        { id: "yes", label: "Proceed", to: next },
        { id: "stop", label: "Finish", to: null },
      ],
      scope: {
        artifacts: scope.map((key) => ({ id: key + ".data", required: true })),
      },
    },
  };
}
export function phaseDefinition(): WorkflowInput {
  const nodes = [
    machine("dispatch"),
    machine("draft", true),
    gate("review", ["draft"], "seal"),
    machine("seal", true),
    machine("admit", true),
    machine("combine", true),
    gate("accept", ["admit", "combine"], "prepare"),
    machine("prepare", true),
    gate("authorize", ["prepare"], "produce"),
    {
      ...machine("produce"),
      approvalRequirements: [
        {
          decisionId: "authorize",
          choiceId: "yes",
          artifacts: ["prepare.data"],
        },
      ],
    },
  ];
  const edges: [string, string | null, string?][] = [
    ["dispatch", "draft", "fresh"],
    ["dispatch", "admit", "reuse"],
    ["draft", "review"],
    ["review", "seal"],
    ["review", null],
    ["seal", "prepare"],
    ["admit", "combine"],
    ["combine", "accept"],
    ["accept", "prepare"],
    ["accept", null],
    ["prepare", "authorize"],
    ["authorize", "produce"],
    ["authorize", null],
    ["produce", null],
  ];
  return {
    kind: "workflow-kernel",
    name: "test-phases",
    goal: "Create a reviewed deliverable",
    customNodes: nodes,
    outputSchemas: nodes
      .filter((item) => item.outputSchemas.length)
      .map(({ id }) => ({
        id,
        description: id,
        artifacts: [
          {
            id: "data",
            kind: "file",
            required: true,
            paths: [`files/${id}.json`],
            lifetime: "run",
            validations: ["artifact-exists"],
          },
        ],
        evidence: [],
      })),
    routing: {
      fields: [{ id: "phase-entry", values: ["fresh", "reuse"] }],
      routes: [
        {
          id: "finish",
          nodeOrder: [
            "dispatch",
            "draft",
            "review",
            "seal",
            "prepare",
            "authorize",
          ],
        },
        {
          id: "continue",
          nodeOrder: [
            "dispatch",
            "draft",
            "review",
            "seal",
            "prepare",
            "authorize",
            "produce",
          ],
        },
        {
          id: "reuse",
          nodeOrder: [
            "dispatch",
            "admit",
            "combine",
            "accept",
            "prepare",
            "authorize",
            "produce",
          ],
        },
      ],
      transitions: edges.map(([from, to, entry]) => ({
        from,
        to,
        condition: "success",
        ...(entry ? { when: { field: "phase-entry", equals: entry } } : {}),
      })),
    },
    phaseHandoffs: {
      version: 1,
      dispatch: "dispatch",
      fresh: { id: "fresh", firstNode: "draft" },
      phases: [{ id: "authoring", nodes: ["draft", "review", "seal"] }],
      boundaries: [
        {
          id: "reviewed",
          node: "seal",
          artifact: "seal.data",
          requiredDecisions: [{ decisionId: "review", choiceId: "yes" }],
        },
      ],
      terminals: [{ node: "authorize", choiceId: "stop" }],
      intake: {
        id: "reuse",
        boundary: "reviewed",
        firstNode: "admit",
        artifact: "admit.data",
        maxSources: 2,
        maxBytes: 4096,
        reconcile: "combine",
        review: "accept",
        accept: "yes",
        prepare: "prepare",
        authorize: "authorize",
        proceed: "yes",
        destination: "produce",
        forbiddenReturns: ["draft"],
      },
    },
  };
}
