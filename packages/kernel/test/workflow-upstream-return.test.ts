import { it, expect } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWorkflow } from "../src/workflow/contract.js";
import {
  createWorkflowRuntime,
  prepareWorkflowGateAnswer,
  requestWorkflowUpstreamReview,
  reopenWorkflowStage,
} from "../src/workflow-runtime/public.js";
import { hashSkillSource } from "../src/skill/identity.js";
import {
  projectWorkflowState,
  withLocalReturnBudget,
} from "../src/workflow-runtime/index.js";
import type {
  NodeTemplate,
  OutputSchema,
  WorkflowInput,
} from "../src/types.js";

function machine(id: string, outputSchemas: string[] = []): NodeTemplate {
  return {
    id,
    label: id,
    kind: "action",
    responsibility: id,
    implementation: { skill: id, operation: "default", scope: "main" },
    operations: [],
    guardrails: [],
    outputSchemas,
  };
}
function schema(
  id: string,
  files: Record<string, string | string[]>,
): OutputSchema {
  return {
    id,
    description: id,
    evidence: [],
    artifacts: Object.entries(files).map(([name, relative]) => ({
      id: name,
      kind: "file",
      paths: Array.isArray(relative) ? relative : [relative],
      lifetime: "run",
      required: true,
      validations: ["artifact-exists"],
    })),
  };
}
function gate(
  id: string,
  scope: string[],
  destinations: string[],
): NodeTemplate {
  return {
    ...machine(id),
    kind: "decision",
    decision: {
      id,
      question: "Return on this evidence?",
      rationale: { required: true },
      reviewer: { authorities: ["engineer"] },
      scope: { artifacts: scope.map((item) => ({ id: item, required: true })) },
      inputs: {
        type: "object",
        fields: [{ id: "new-scope", type: "string", required: true }],
      },
      choices: destinations.map((to) => ({
        id: "reopen-" + to,
        label: "Reopen " + to,
        to,
      })),
    },
  };
}
function input(): WorkflowInput {
  const policy: NodeTemplate = {
    ...machine("policy"),
    kind: "decision",
    decision: {
      id: "scope",
      question: "Select the checks",
      choices: [
        {
          id: "approve",
          label: "Approve",
          to: "checks",
          inputs: {
            type: "object",
            fields: [
              {
                id: "tools",
                type: "string",
                required: true,
                values: ["full", "reduced"],
              },
            ],
          },
        },
      ],
    },
  };
  const review = gate("review-return", ["reviewed.report"], ["draft"]);
  const finding = gate(
    "finding-return",
    ["checkpoint.report", "checkpoint.steps"],
    ["draft", "review"],
  );
  const checks = machine("checks", ["terminal"]);
  checks.returnCheckpoint = {
    gate: finding.id,
    when: { field: "finding", equals: "upstream" },
    outputSchema: "checkpoint",
    trigger: {
      artifact: "checkpoint.report",
      logArtifact: "checkpoint.steps",
      resultKey: "output",
      passedKey: "passed",
      latestBy: "tool",
      runnerChange: {
        path: "runner-change.json",
        scopeArtifact: "drafted.draft",
        runnerKey: "runner",
      },
    },
    budget: {
      logArtifact: "checkpoint.steps",
      decisionId: "scope",
      scopeInput: "tools",
      counters: [
        {
          id: "visits",
          present: ["tool"],
          absent: ["agent"],
          operations: ["check"],
          limits: { full: 3, reduced: 1 },
        },
      ],
    },
  };
  return {
    kind: "workflow-kernel",
    name: "return-example",
    goal: "Correct a reviewed report",
    customNodes: [
      machine("draft", ["drafted"]),
      machine("review", ["reviewed"]),
      policy,
      checks,
      review,
      finding,
    ],
    outputSchemas: [
      schema("drafted", { draft: "draft.json" }),
      schema("reviewed", { report: "review.json" }),
      schema("checkpoint", {
        report: ["finding.json", "runner-change.json"],
        steps: "steps.json",
      }),
      schema("terminal", { verdict: "terminal.json" }),
    ],
    routing: {
      fields: {
        verdict: ["accept", "send-back"],
        finding: ["upstream", "complete"],
      },
      transitions: [
        { from: "draft", to: "review", condition: "success" },
        {
          from: "review",
          to: "policy",
          condition: "success",
          when: { field: "verdict", equals: "accept" },
        },
        {
          from: "review",
          to: review.id,
          condition: "success",
          when: { field: "verdict", equals: "send-back" },
        },
        { from: "policy", to: "checks", condition: "success" },
        { from: "checks", to: null, condition: "success" },
        {
          from: "checks",
          to: finding.id,
          condition: "success",
          when: checks.returnCheckpoint.when,
        },
        ...[review, finding].flatMap((decision) =>
          decision.decision!.choices.map((choice) => ({
            from: decision.id,
            to: choice.to!,
            condition: "success" as const,
            maxReturns: 1,
          })),
        ),
      ],
    },
  };
}

it("requires a new episode when a fixed input changes after an authorized reopen", async () => {
  const directory = await fs.mkdtemp(
    path.join(os.tmpdir(), "badger-fixed-return-"),
  );
  try {
    const episode = path.join(directory, "episode");
    const packageRoot = path.join(directory, "package");
    const source = path.join(packageRoot, "fixture");
    const runRoot = path.join(directory, "run");
    await Promise.all(
      [
        episode,
        runRoot,
        source,
        path.join(packageRoot, "sources"),
        path.join(packageRoot, "reference"),
      ].map((folder) => fs.mkdir(folder, { recursive: true })),
    );
    await fs.writeFile(
      path.join(source, "stage.py"),
      "raise SystemExit('a reconciled reopen must not execute twice')\n",
    );
    const hash = await hashSkillSource(source);
    await fs.rename(source, path.join(packageRoot, "sources", hash));
    const workflow = input();
    const draft = workflow.customNodes.find((node) => node.id === "draft")!;
    draft.nativeReopen = {
      skillHash: hash,
      entrypoint: "stage.py",
      root: "episode",
      absentPaths: ["already-cleared.json"],
      fixedArtifacts: ["drafted.draft"],
      settings: { path: "run.json", flags: [] },
    };
    const draftSchema = workflow.outputSchemas!.find(
      (schema) => schema.id === "drafted",
    )!;
    draftSchema.externalRoots = {
      episode: { description: "Synthetic fixed batch" },
    };
    Object.assign(draftSchema.artifacts[0], {
      root: "episode",
      verification: "receipt",
    });
    for (const decision of workflow.customNodes.filter((node) =>
      node.decision?.choices.some((choice) => choice.to === "draft"),
    )) {
      decision.decision!.scope!.artifacts!.push({
        id: "drafted.draft",
        required: true,
      });
    }
    const protocol = normalizeWorkflow(workflow).protocol;
    await fs.writeFile(
      path.join(packageRoot, "reference/workflow-protocol.json"),
      JSON.stringify(protocol),
    );
    await fs.writeFile(
      path.join(episode, "run.json"),
      JSON.stringify({ stages: {} }),
    );
    const fixed = path.join(episode, "draft.json");
    await fs.writeFile(fixed, "fixed batch");
    const runtime = createWorkflowRuntime();
    let current = await runtime.start({
      protocol,
      runRoot,
      runId: "fixed",
      externalRoots: { episode },
    });
    const submit = (
      artifacts: Record<string, string>,
      routing?: Record<string, string>,
    ) =>
      runtime.submit(runRoot, {
        runId: current.runId,
        revision: current.revision,
        actionId: current.pendingAction!.id,
        nodeId: current.currentNode!,
        execution: current.execution,
        status: "succeeded",
        summary: "Reviewed fixture",
        artifacts,
        routing,
      });
    current = await submit({ draft: "draft.json" });
    await fs.writeFile(path.join(runRoot, "review.json"), "review findings");
    current = await submit({ report: "review.json" }, { verdict: "send-back" });
    const answer = prepareWorkflowGateAnswer(
      current,
      {
        choiceId: "reopen-draft",
        inputs: { "new-scope": "Correct wording within this batch" },
        rationale: "Review the recorded finding",
      },
      { subject: "operator", authorities: ["engineer"] },
    );
    current = await runtime.submit(runRoot, answer);
    expect(current.currentNode).toBe("draft");
    expect((await submit({ draft: "draft.json" })).blockers.join(" ")).toMatch(
      /native reopen/i,
    );
    await fs.writeFile(fixed, "different before reopen");
    await expect(
      reopenWorkflowStage(runRoot, packageRoot, process.execPath),
    ).rejects.toThrow(/drift|changed/i);
    await fs.writeFile(fixed, "fixed batch");
    await reopenWorkflowStage(runRoot, packageRoot, process.execPath);
    await fs.writeFile(fixed, "different after reopen");
    const blocked = await submit({ draft: "draft.json" });
    expect(blocked.blockers.join(" ")).toMatch(/new episode/i);
    expect(blocked.revision).toBe(current.revision);
    await fs.writeFile(fixed, "fixed batch");
    expect((await submit({ draft: "draft.json" })).currentNode).toBe("review");
  } finally {
    await fs.rm(directory, { recursive: true, force: true });
  }
});

it.each(["native finding", "changed runner"])(
  "shares the return allowance and preserves spent native checks after a %s",
  async (triggerKind) => {
    const root = await fs.mkdtemp(path.join(os.tmpdir(), "badger-upstream-"));
    try {
      const protocol = normalizeWorkflow(input()).protocol;
      let runtime = createWorkflowRuntime();
      let current = await runtime.start({
        protocol,
        runRoot: root,
        runId: "upstream",
      });
      const finish = async (
        artifacts: Record<string, string>,
        routing?: Record<string, string>,
      ) => {
        current = await runtime.submit(root, {
          runId: current.runId,
          revision: current.revision,
          actionId: current.pendingAction!.id,
          nodeId: current.currentNode!,
          status: "succeeded",
          summary: "Recorded evidence",
          artifacts,
          routing,
          execution: current.execution,
        });
      };
      const decide = async (
        choiceId: string,
        inputs: Record<string, string>,
      ) => {
        const answer = prepareWorkflowGateAnswer(
          current,
          { choiceId, inputs, rationale: "Review the changed file" },
          { subject: "local operator", authorities: ["engineer"] },
        );
        current = await runtime.submit(root, answer);
        return answer;
      };
      await fs.writeFile(path.join(root, "draft.json"), "first draft");
      await finish({ draft: "draft.json" });
      await fs.writeFile(path.join(root, "review.json"), "send it back");
      await finish({ report: "review.json" }, { verdict: "send-back" });
      expect(current.currentNode).toBe("review-return");
      const trigger = current.pendingAction!.scope!.artifacts[0];
      await fs.writeFile(path.join(root, "review.json"), "changed");
      await expect(
        decide("reopen-draft", { "new-scope": "revise the draft" }),
      ).rejects.toThrow(/drift|changed/i);
      await fs.writeFile(path.join(root, "review.json"), "send it back");
      current = (await runtime.inspect(root))!;
      const firstAnswer = await decide("reopen-draft", {
        "new-scope": "revise the draft",
      });
      expect(current.currentNode).toBe("draft");
      expect(current.currentArtifactVersions).toEqual({});
      expect(current.decisionReceipts.at(-1)?.upstreamReturn).toMatchObject({
        destination: "draft",
        remaining: 0,
      });
      expect(
        Buffer.from(
          await fs.readFile(
            path.join(
              root,
              ".badger/upstream-return-evidence",
              trigger.contentHash + ".base64",
            ),
            "utf8",
          ),
          "base64",
        ).toString(),
      ).toBe("send it back");
      const returnedAttempt = current.attemptId;
      await expect(runtime.submit(root, firstAnswer)).rejects.toThrow();
      runtime = createWorkflowRuntime();
      current = await runtime.resume(root);
      expect(current.attemptId).toBe(returnedAttempt);
      const approvedRunner = { host: "local", tools: ["syntax", "coverage"] };
      await fs.writeFile(
        path.join(root, "draft.json"),
        JSON.stringify({ runner: approvedRunner }),
      );
      await finish({ draft: "draft.json" });
      await fs.writeFile(path.join(root, "review.json"), "accept");
      await finish({ report: "review.json" }, { verdict: "accept" });
      await decide("approve", { tools: "full" });
      const failure = {
        passed: false,
        reason: "The requirements need correction",
      };
      const passing = { passed: true };
      const requestFromFile = () =>
        requestWorkflowUpstreamReview(root, { reportPath: "finding.json" });
      await fs.writeFile(
        path.join(root, "steps.json"),
        JSON.stringify([
          { tool: "syntax", output: failure },
          { tool: "syntax", output: passing },
        ]),
      );
      for (const report of [passing, failure]) {
        await fs.writeFile(
          path.join(root, "finding.json"),
          JSON.stringify(report),
        );
        const refused = await requestFromFile();
        expect(refused.disposition).toBe("blocked");
        expect(refused.revision).toBe(current.revision);
      }
      await expect(
        requestWorkflowUpstreamReview(root, {
          inspectRunner: async () => approvedRunner,
        }),
      ).rejects.toThrow(/change to the measured runner/i);
      await fs.writeFile(
        path.join(root, "steps.json"),
        JSON.stringify([
          { tool: "coverage", output: passing },
          { tool: "syntax", output: failure },
        ]),
      );
      current =
        triggerKind === "native finding"
          ? await requestFromFile()
          : await requestWorkflowUpstreamReview(root, {
              inspectRunner: async () => ({ host: "local", tools: ["syntax"] }),
            });
      expect(current.currentNode).toBe("finding-return");
      expect(
        current.pendingAction?.choices?.map((choice) => choice.id),
      ).toEqual(["reopen-review"]);
      await decide("reopen-review", {
        "new-scope": "recheck the requirements",
      });
      expect(current.currentNode).toBe("review");
      expect(current.currentArtifactVersions["drafted.draft"]).toBeDefined();
      expect(
        current.currentArtifactVersions["checkpoint.report"],
      ).toBeUndefined();
      expect(current.decisionReceipts.at(-1)?.upstreamReturn?.spent).toEqual({
        visits: 2,
      });
      await finish({ report: "review.json" }, { verdict: "accept" });
      await decide("approve", { tools: "reduced" });
      await fs.writeFile(path.join(root, "steps.json"), "[]");
      let called = false;
      await expect(
        withLocalReturnBudget(root, current, "check", async () => {
          called = true;
        }),
      ).rejects.toThrow(/budget exhausted/);
      expect(called).toBe(false);
      expect(
        (await projectWorkflowState(root))!.decisionReceipts.some(
          (receipt) => receipt.actionId === firstAnswer.actionId,
        ),
      ).toBe(true);
    } finally {
      await fs.rm(root, { recursive: true, force: true });
    }
  },
  20000,
);
