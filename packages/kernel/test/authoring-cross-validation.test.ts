import { describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWorkflow } from "../src/workflow/contract.js";
import {
  crossValidateAuthoredGuidance,
  type AuthoredGuidanceDocument,
} from "../src/authoring/cross-validation.js";
import type { WorkflowInput } from "../src/types.js";
import { createWorkflowRuntime } from "../src/workflow-runtime/index.js";
import { readRunState } from "../src/engine/state.js";
import { executableContentFindings } from "../src/authoring/commands.js";
import {
  mappedDecisionGuide,
  mappedManualHandoffs,
} from "../src/authoring/mapped-package.js";
import { MAX_ARTIFACT_BYTES } from "../src/authoring/lifecycle.js";
import { nodeContractMarkdown } from "../src/authoring/node-contract.js";

function workflow(): ReturnType<typeof normalizeWorkflow>["protocol"] {
  const input: WorkflowInput = {
    kind: "workflow-kernel",
    name: "cross-validation-workflow",
    goal: "Validate authored guidance against runtime contracts.",
    customNodes: [
      {
        id: "review",
        label: "Review",
        kind: "decision",
        responsibility: "Review the prepared result.",
        implementation: {
          skill: "review-skill",
          operation: "default",
          scope: "main",
        },
        requiredSkillCalls: [
          {
            skill: "evidence-skill",
            operation: "require",
            scope: "main",
          },
        ],
        operations: ["require", "augment", "disable"],
        outputSchemas: ["review-output"],
        guardrails: [
          {
            id: "review-guard",
            label: "Review guard",
            validation: "semantic",
          },
        ],
        decision: {
          id: "review-decision",
          question: "Should the result be approved?",
          choices: [
            { id: "approve", label: "Approve", to: "finish" },
            { id: "reject", label: "Reject", to: "review" },
          ],
        },
      },
      {
        id: "finish",
        label: "Finish",
        kind: "action",
        responsibility: "Complete the workflow.",
        implementation: {
          skill: "finish-skill",
          operation: "default",
          scope: "main",
        },
        operations: ["require", "augment", "disable"],
        outputSchemas: [],
        guardrails: [],
      },
    ],
    outputSchemas: [
      {
        id: "review-output",
        description: "Reviewed result.",
        artifacts: [
          {
            id: "report",
            kind: "file",
            required: true,
            paths: ["reports/review.txt"],
            validations: ["artifact-exists"],
            lifetime: "run",
          },
        ],
        evidence: [{ id: "review-summary", required: true }],
      },
    ],
    routing: {
      transitions: [
        { from: "review", to: "finish", condition: "success" },
        { from: "review", to: "review", condition: "failure" },
        { from: "finish", to: null, condition: "success" },
      ],
      routes: [
        { id: "approved", nodeOrder: ["review", "finish"] },
        { id: "rejected", nodeOrder: ["review"] },
      ],
    },
  };
  return normalizeWorkflow(input).protocol;
}

function documents(overrides: Partial<Record<string, string>> = {}) {
  const defaults: Record<string, string> = {
    "cross-validation-workflow-review/SKILL.md": [
      "## Guidance",
      "### Required Skill Calls",
      "Required Skill Call: evidence-skill (require, main, guarded).",
      "### Evidence",
      "Output Schema: review-output.",
      "Guardrail: review-guard.",
      "### Recovery",
      "WorkflowRuntime owns recovery and persists the current Node.",
      "For output schema review-output, required artifact report and evidence review-summary are bound; select the exact accepted artifact version and content hash with producer identity.",
    ].join("\n"),
    "reference/decision-points.md": [
      "## Classification",
      "Decision: review-decision.",
      "Choice: approve -> finish.",
      "Choice: reject -> review.",
      "Route: approved.",
      "Route: rejected.",
      "Genuine user decision, automatic handling, stop condition, and manual handoff are distinct.",
    ].join("\n"),
    "reference/recovery.md": [
      "## Recovery",
      "Recovery Authority: WorkflowRuntime.",
      "Read persisted state in a fresh process and resume the current Node.",
      "Use exact accepted artifact versions, never an implicit latest artifact.",
    ].join("\n"),
  };
  return Object.entries({ ...defaults, ...overrides }).map(
    ([path, content]) => ({ path, content }) satisfies AuthoredGuidanceDocument,
  );
}

function linearWorkflow() {
  const input: WorkflowInput = {
    kind: "workflow-kernel",
    name: "route-invariance",
    goal: "Prove authored prose cannot select a runtime route.",
    customNodes: [
      {
        id: "prepare",
        label: "Prepare",
        kind: "action",
        responsibility: "Prepare the input.",
        implementation: {
          skill: "prepare-skill",
          operation: "default",
          scope: "main",
        },
        operations: ["require", "augment", "disable"],
        outputSchemas: [],
        guardrails: [],
      },
      {
        id: "finish",
        label: "Finish",
        kind: "action",
        responsibility: "Finish the workflow.",
        implementation: {
          skill: "finish-skill",
          operation: "default",
          scope: "main",
        },
        operations: ["require", "augment", "disable"],
        outputSchemas: [],
        guardrails: [],
      },
    ],
  };
  return normalizeWorkflow(input).protocol;
}

describe("authored guidance cross-validation", () => {
  it("keeps small guides stable and groups repeated guard text only on overflow", () => {
    const protocol = workflow();
    protocol.edges.push({ from: "review", to: "review", condition: "success" });
    const repeated = "复核".repeat(1200);
    const guards = Array.from({ length: 40 }, (_, index) => ({
      id: "gate-" + index,
      label: repeated,
      validation: "semantic" as const,
    }));
    const [review, finish] = protocol.nodes;
    review!.guardrails = guards.slice(0, 2);
    finish!.guardrails = guards.slice(2, 3);
    const small = mappedDecisionGuide(protocol);
    expect(small.split(repeated)).toHaveLength(4);
    expect(small).toContain("- review: gate-0 — " + repeated);
    finish!.guardrails = guards.slice(2, 10);
    const expanded = mappedDecisionGuide(protocol);
    expect(Buffer.byteLength(expanded)).toBeGreaterThan(64 * 1024);
    expect(expanded.split(repeated)).toHaveLength(11);
    const replay = mappedDecisionGuide(protocol, undefined, "transitions");
    expect(Buffer.byteLength(replay)).toBeLessThanOrEqual(64 * 1024);
    expect(replay.split(repeated)).toHaveLength(2);
    finish!.guardrails = guards.slice(2);
    const grouped = mappedDecisionGuide(protocol);
    expect(Buffer.byteLength(grouped)).toBeLessThanOrEqual(MAX_ARTIFACT_BYTES);
    expect(grouped.split(repeated)).toHaveLength(2);
    for (const node of protocol.nodes)
      for (const guard of node.guardrails)
        expect(grouped).toContain(node.id + ": " + guard.id);
    expect(grouped).toContain("Decision: review-decision");
    expect(grouped).toContain("Route: approved");
    expect(grouped).toContain("## Manual Handoffs");
  });

  it("indexes every distinct guard against the frozen protocol if grouping is insufficient", () => {
    const protocol = workflow();
    protocol.edges.push({ from: "review", to: "review", condition: "success" });
    const guards = Array.from({ length: 45 }, (_, index) => ({
      id: "unique-" + index,
      label: "Condition " + index + " " + "x".repeat(6000),
      validation: "semantic" as const,
    }));
    protocol.nodes[0]!.guardrails = guards;
    const guide = mappedDecisionGuide(protocol);
    expect(Buffer.byteLength(guide)).toBeLessThanOrEqual(MAX_ARTIFACT_BYTES);
    expect(guide).toContain("workflow-protocol.json");
    for (const guard of guards) expect(guide).toContain(guard.id);
    expect(guide).toContain("Choice: approve");
    expect(protocol.nodes[0]!.guardrails).toEqual(guards);
  });

  it("describes only active manual actions and their executable transitions", () => {
    const protocol = workflow();
    const action = protocol.nodes.find((node) => node.id === "finish")!;
    protocol.nodes.push(
      { ...action, id: "prepare" },
      {
        ...action,
        id: "contact-owner",
        kind: "handoff",
        responsibility: "Obtain the owner's signed report.",
      },
      { ...action, id: "retired", kind: "handoff", disabled: true },
    );
    protocol.edges = [
      { from: "prepare", to: "finish", condition: "success" },
      { from: "prepare", to: "contact-owner", condition: "failure" },
      {
        from: "finish",
        to: "review",
        condition: "success",
        when: {
          all: [
            { field: "quality", equals: "low" },
            { field: "scope", equals: "current" },
          ],
        },
      },
      { from: "finish", to: "contact-owner", condition: "success" },
      { from: "review", to: "finish", condition: "success" },
      { from: "review", to: "review", condition: "success", maxReturns: 1 },
      { from: "contact-owner", to: null, condition: "success" },
      { from: "contact-owner", to: "retired", condition: "pause" },
      { from: "retired", to: "review", condition: "success" },
    ];
    const guide = mappedManualHandoffs(protocol).join("\n");
    expect(guide).toContain("Obtain the owner's signed report.");
    expect(guide).toContain(
      "`finish` → `review` (when `quality=low` and `scope=current`)",
    );
    expect(guide).toContain("`finish` → `contact-owner` (otherwise)");
    expect(guide).toContain(
      "`review` → `review` (when `review-decision=reject`) (return limit 1 per Run)",
    );
    expect(guide).toContain("`contact-owner` → completion");
    expect(guide).not.toMatch(/prepare|retired/u);
    expect(
      mappedManualHandoffs({ ...protocol, nodes: [action] }).join("\n"),
    ).not.toContain("→");
  });

  it("accepts guidance that matches declared runtime semantics", () => {
    const result = crossValidateAuthoredGuidance({
      workflow: workflow(),
      documents: documents(),
    });
    expect(result.passed).toBe(true);
    expect(result.findings).toEqual([]);
    expect(result.authority).toBe("WorkflowProtocol");
  });

  it("attributes overlapping stage names to their exact files and reads prose in context", () => {
    const protocol = workflow();
    const owner = protocol.nodes.find((node) => node.id === "review")!;
    protocol.nodes.push({
      ...owner,
      id: "authorize-review",
      outputSchemas: [],
      guardrails: [],
      requiredSkillCalls: [],
      decision: undefined,
    });
    const guides = [
      {
        path: "cross-validation-workflow-authorize-review/SKILL.md",
        content: "Obtain permission to reopen the review.",
      },
      ...documents(),
      {
        path: "reference/skill-review.md",
        content:
          "Hand off to Stage 2. Use native skip to produce the accepted output. A separate Python process checked the file. Record the Attempt identity. An edited result cannot advance the stage.",
      },
    ];
    const result = crossValidateAuthoredGuidance({
      workflow: protocol,
      documents: guides,
    });
    expect(result.findings, JSON.stringify(result.findings)).toEqual([]);
    guides[0]!.content = "NEXT: missing-stage. Write the persisted Run state.";
    const invalid = crossValidateAuthoredGuidance({
      workflow: protocol,
      documents: guides,
    });
    expect(invalid.findings.map((finding) => finding.code)).toEqual(
      expect.arrayContaining(["hidden-exit", "direct-run-state-instruction"]),
    );
  });

  it("requires version provenance at the producing Node and retains genuine command findings", () => {
    const protocol = workflow();
    const owner = protocol.nodes.find((node) => node.id === "review")!;
    const projected = nodeContractMarkdown(protocol, owner);
    const ownerPath = "cross-validation-workflow-review/SKILL.md";
    const withoutBinding = projected
      .split("\n")
      .filter((line) => !line.includes("producer identity"))
      .join("\n");
    const result = crossValidateAuthoredGuidance({
      workflow: protocol,
      documents: documents({
        [ownerPath]: withoutBinding,
        "cross-validation-workflow-finish/SKILL.md": projected,
      }),
    });
    expect(result.findings).toContainEqual(
      expect.objectContaining({
        code: "artifact-selection-without-version",
        path: ownerPath,
        subject: "review-output.report",
      }),
    );
    expect(
      crossValidateAuthoredGuidance({
        workflow: protocol,
        documents: documents({ [ownerPath]: projected }),
      }).findings,
    ).toEqual([]);
    expect(
      executableContentFindings(
        "The worker uses the locked Python interpreter. Run `node scripts/workflow-state.mjs next` to read the action.",
        ownerPath,
      ),
    ).toEqual([]);
    expect(
      executableContentFindings(
        "To continue, execute python3 unregistered.py",
        ownerPath,
      ),
    ).not.toEqual([]);
  });

  it("rejects undeclared and contradictory runtime instructions", () => {
    const result = crossValidateAuthoredGuidance({
      workflow: workflow(),
      documents: documents({
        "cross-validation-workflow-review/SKILL.md": [
          "## Guidance",
          "Required Skill Call: invented-skill.",
          "Output Schema: invented-output.",
          "Guardrail: invented-guard.",
          "Warning: the agent owns recovery and writes Run state.",
          "Always use the latest artifact.",
          "NEXT: hidden-node.",
        ].join("\n"),
        "reference/decision-points.md": [
          "## Classification",
          "Choice: invented-choice -> hidden-node.",
          "Choice: approve -> review.",
          "Route: invented-route.",
        ].join("\n"),
      }),
    });

    expect(result.passed).toBe(false);
    expect(result.findings.map((finding) => finding.code)).toEqual(
      expect.arrayContaining([
        "missing-required-skill-call",
        "undeclared-skill-call",
        "missing-output-schema",
        "undeclared-output-schema",
        "missing-guardrail",
        "undeclared-guardrail",
        "alternate-recovery-authority",
        "direct-run-state-instruction",
        "implicit-latest-artifact",
        "hidden-exit",
        "undeclared-choice",
        "contradictory-transition",
        "undeclared-route",
      ]),
    );
  });

  it("ignores prohibitions that explain the runtime boundary", () => {
    const result = crossValidateAuthoredGuidance({
      workflow: workflow(),
      documents: documents({
        "reference/recovery.md": [
          "## Recovery",
          "Never let authored prose mutate Run state.",
          "Do not select the latest artifact.",
          "Never create a route absent from WorkflowProtocol.",
          "WorkflowRuntime remains the recovery authority.",
        ].join("\n"),
      }),
    });

    expect(result.findings.map((finding) => finding.code)).not.toEqual(
      expect.arrayContaining([
        "direct-run-state-instruction",
        "implicit-latest-artifact",
        "hidden-exit",
      ]),
    );
  });

  it("keeps committed runtime routing independent from authored prose", async () => {
    const root = await fs.mkdtemp(
      path.join(os.tmpdir(), "badger-cross-validation-runtime-"),
    );
    try {
      const started = await createWorkflowRuntime().start({
        protocol: linearWorkflow(),
        runRoot: root,
        runId: "route-invariance-run",
      });
      await fs.writeFile(
        path.join(root, "SKILL.md"),
        "NEXT: hidden-node\nThe prose selects a different route.\n",
      );

      const completed = await createWorkflowRuntime().submit(root, {
        actionId: started.pendingAction!.id,
        nodeId: "prepare",
        status: "succeeded",
        summary: "Prepared the input.",
      });

      expect(completed.currentNode).toBe("finish");
      expect((await readRunState(root)).currentStep).toBe(
        completed.pendingAction!.stepId,
      );
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  });
});
