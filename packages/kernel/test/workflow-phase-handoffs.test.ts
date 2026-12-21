import { afterEach, beforeEach, expect, it } from "vitest";
import { runProvenance } from "../src/run-provenance.js";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { normalizeWorkflow } from "../src/workflow/contract.js";
import {
  createWorkflowRuntime,
  previewPhaseHandoff,
  type PhaseHost,
  type WorkflowContinuation,
} from "../src/workflow-runtime/public.js";
import type { NodeTemplate, WorkflowInput } from "../src/types.js";
import {
  crossValidateAuthoredGuidance,
  preflightWriterGuidance,
} from "../src/authoring/cross-validation.js";
import {
  guidanceNodePath,
  nodeContractMarkdown,
} from "../src/authoring/node-contract.js";
import { hashDirectory, sha256 } from "../src/util.js";
import { generatePackage } from "../src/factory/generate.js";
import { certifyWorkflowExecution } from "../src/eval/workflow-execution.js";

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
function definition(): WorkflowInput {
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

it("preflights the frozen phase protocol and checks its hash and guidance", () => {
  const { protocol: workflow } = normalizeWorkflow(definition());
  expect(workflow.schemaVersion).toBe(2);
  const frozen = JSON.stringify(workflow);
  const workflowProtocolHash = sha256(frozen);
  const documents = [
    {
      path: "reference/decision-points.md",
      content: [
        "Decision: review",
        "Decision: accept",
        "Decision: authorize",
        "Choice: yes",
        "Choice: stop",
        ...workflow.evals.flatMap((e) =>
          (e.expectedRoutes ?? []).map((r) => "Route: " + r.id),
        ),
      ].join("\n"),
    },
    {
      path: "reference/recovery.md",
      content: "WorkflowRuntime owns recovery.",
    },
    ...workflow.nodes.map((node) => ({
      path: guidanceNodePath(workflow, node),
      content: nodeContractMarkdown(workflow, node),
    })),
  ];
  const input = { workflow, documents, workflowProtocolHash };
  expect(preflightWriterGuidance(input)).toEqual([]);
  expect(crossValidateAuthoredGuidance(input)).toMatchObject({
    passed: true,
    workflowProtocolHash,
    findings: [],
  });
  expect(JSON.stringify(workflow)).toBe(frozen);
  expect(
    preflightWriterGuidance({ ...input, workflowProtocolHash: "0".repeat(64) }),
  ).toContainEqual(expect.stringContaining("current WorkflowProtocol hash"));
  expect(
    preflightWriterGuidance({
      ...input,
      documents: [
        ...documents,
        { path: "SKILL.md", content: "NEXT: nonexistent-node." },
      ],
    }),
  ).toContainEqual(expect.stringContaining("nonexistent-node"));
});

it("returns a critical finding for unsupported or inconsistent phase protocols", () => {
  const { protocol } = normalizeWorkflow(definition());
  const invalid = structuredClone(protocol);
  invalid.phaseHandoffs!.intake.maxSources = 0;
  const noFeature = structuredClone(protocol);
  noFeature.capabilities!.features = noFeature.capabilities!.features.filter(
    (f) => f !== "verified-phase-handoffs",
  );
  for (const workflow of [
    invalid,
    noFeature,
    { ...protocol, phaseHandoffs: undefined },
    { ...protocol, evals: undefined as never },
    { ...protocol, capabilities: undefined },
    { ...protocol, schemaVersion: 1 as const },
    {
      ...protocol,
      schemaVersion: 3 as never,
      phaseHandoffs: undefined,
      capabilities: undefined,
    },
  ]) {
    const result = crossValidateAuthoredGuidance({ workflow, documents: [] });
    expect(result.passed).toBe(false);
    expect(result.findings).toEqual([
      expect.objectContaining({
        code: "invalid-workflow-protocol",
        severity: "critical",
      }),
    ]);
  }
});

let projectRoot: string;
beforeEach(async () => {
  projectRoot = await fs.mkdtemp(path.join(os.tmpdir(), "phase-test-"));
});
afterEach(async () => {
  await fs.rm(projectRoot, { recursive: true, force: true });
});

it("certifies an intake checker from a completed disposable source and observes only the receiver", async () => {
  const content = `
    import {mkdir, readFile, writeFile} from 'node:fs/promises';
    import assert from 'node:assert/strict';
    export async function sample({run, runRoot}) {
      const id = run.currentNode;
      if (run.pendingAction.type === 'ask_user') return {
        answer: { choiceId: id === 'authorize' ? 'stop' : 'yes' },
        reviewer: {subject:'example', authorities:['operator']}
      };
      if (id === 'dispatch' || id === 'admit') return {submission:{}};
      if (id === 'combine') {
        assert.equal(run.phaseEntry.count,1);
        const source = JSON.parse(await readFile(runRoot+'/files/admit.json','utf8'));
        assert.equal(source.members.length,1);
        assert.equal(source.members[0].payload.reviewed.node,'seal');
        return {input:{runRoot}};
      }
      await mkdir(runRoot+'/files',{recursive:true});
      const file = 'files/'+id+'.json';
      await writeFile(runRoot+'/'+file,JSON.stringify({node:id}));
      return {submission:{artifacts:{[id+'.data']:file}}};
    }
    export async function verify({runRoot}) {
      await writeFile(runRoot+'/files/combine.json','{}');
      return {artifacts:{'combine.data':'files/combine.json'},evidence:{},verification:{
        kind:'automated-check',role:'combine',status:'passed',
        evidence:{summary:'Combined sample',outputHash:'a'.repeat(64),durationMs:0,truncated:false}
      }};
    }`;
  const input = definition();
  const workflow = normalizeWorkflow(input).protocol;
  workflow.capabilities!.durability = {
    version: 1,
    capabilities: [
      "mutation-locks",
      "revision-fences",
      "transition-journal",
      "verification-receipts",
    ],
    bounds: {
      runStateBytes: 262144,
      pendingActionBytes: 262144,
      trajectoryBytes: 8388608,
      artifactsBytes: 1048576,
      claimBytes: 16384,
      transitionJournalBytes: 1048576,
      runLockBytes: 16384,
      verificationReceiptBytes: 262144,
      verificationReceiptCount: 8,
    },
    schemaVersions: {
      runState: 1,
      pendingAction: 1,
      trajectory: 1,
      artifacts: 1,
      revisionClaim: 1,
      transitionJournal: 1,
      runLock: 1,
      verificationReceipt: 1,
    },
    findingCatalogVersion: 1,
  };
  const file = "implementation/combine.mjs";
  workflow.nodes.find((n) => n.id === "combine")!.guardrails = [
    {
      id: "combined",
      label: "Check admitted data",
      validation: "semantic",
      verification: {
        role: "combine",
        kind: "automated-check",
        localChecker: {
          path: file,
          sha256: sha256(content),
          verify: "verify",
          outcomes: [
            {
              id: "combined",
              next: "accept",
              evidence: [],
              artifacts: ["combine.data"],
              fixture: "sample",
            },
          ],
        },
      },
    },
  ];
  const { packageRoot } = await generatePackage({
    destination: path.join(projectRoot, "fixture"),
    projectRoot,
    implementationFiles: [{ path: file, content }],
    plan: {
      schemaVersion: 1,
      goal: input.goal,
      skillCreatorIntent: "new-skill",
      skillSources: [],
      workflow: input,
      defaultLocale: "en",
    },
    proposal: {
      schemaVersion: 1,
      name: input.name,
      goal: input.goal,
      intent: "new-skill",
      planHash: "a".repeat(64),
      proposalHash: "b".repeat(64),
      workflow,
      candidates: [],
      blockers: [],
      warnings: [],
      canInitialize: true,
    },
  });
  const report = await certifyWorkflowExecution({
    protocol: workflow,
    packageRoot,
    generatedPackageHash: await hashDirectory(packageRoot),
  });
  expect(report.blockers).toEqual([]);
  expect(report.evidence.observations).toHaveLength(1);
  expect(
    report.evidence.observations[0].transitions.map((t) => t.from),
  ).toEqual(["dispatch", "admit", "combine"]);
  expect(report.evidence.untestedNodes).toContain("seal");
}, 15000);

const host: PhaseHost = {
  attest: async (runId) => ({
    registrationId: runId,
    publicationId: "pub",
    workflowId: "workflow",
    publishedHash: "a".repeat(64),
    testRun: true,
  }),
};
const runtime = createWorkflowRuntime(host);
const location = (runId: string) => ({
  kind: "standalone" as const,
  projectRoot,
  runId,
});
const root = (id: string) => path.join(projectRoot, ".badger", "runs", id);
async function step(current: WorkflowContinuation, choiceId = "yes") {
  const node = current.currentNode!;
  const context = {
    actionId: current.pendingAction!.id,
    revision: current.revision,
    nodeId: node,
    attemptId: current.attemptId!,
    cycleId: current.cycleId,
    execution: current.execution,
  };
  if (current.pendingAction!.type === "ask_user")
    return runtime.submit(location(current.runId), {
      ...context,
      kind: "decision",
      choiceId,
      reviewer: { subject: "operator", authorities: ["operator"] },
      scope: current.pendingAction!.scope,
    });
  const artifacts: Record<string, string> = {};
  if (["draft", "seal", "combine", "prepare"].includes(node)) {
    const relative = `files/${node}.json`;
    await fs.mkdir(path.join(root(current.runId), "files"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(root(current.runId), relative),
      JSON.stringify({ example: current.runId }),
    );
    artifacts[`${node}.data`] = relative;
  }
  return runtime.submit(location(current.runId), {
    ...context,
    status: "succeeded",
    summary: node,
    ...(Object.keys(artifacts).length ? { artifacts } : {}),
  });
}
async function source(id: string) {
  let current = await runtime.start({
    protocol: normalizeWorkflow(definition()).protocol,
    location: location(id),
  });
  for (const expected of [
    "dispatch",
    "draft",
    "review",
    "seal",
    "prepare",
    "authorize",
  ]) {
    expect(current.currentNode, JSON.stringify(current.blockers)).toBe(
      expected,
    );
    current = await step(current, expected === "authorize" ? "stop" : "yes");
  }
  expect(current.disposition).toBe("done");
}
it("rejects bypasses and missing local scopes at compilation", () => {
  const input = definition();
  input.routing!.transitions.push({
    from: "draft",
    to: "produce",
    condition: "success",
  });
  expect(() => normalizeWorkflow(input)).toThrow(/bypass/);
  const unsafe = definition();
  unsafe.customNodes.at(-1)!.approvalRequirements = [];
  expect(() => normalizeWorkflow(unsafe)).toThrow();
});
it("admits two completed Runs in stable order without transferring permission", async () => {
  await source("alpha");
  await source("beta");
  const request = {
    protocol: normalizeWorkflow(definition()).protocol,
    location: location("target"),
    sources: ["alpha", "beta"],
  };
  const preview = await previewPhaseHandoff(request, host);
  expect(
    await previewPhaseHandoff({ ...request, sources: ["beta", "alpha"] }, host),
  ).toEqual(preview);
  const handoff = {
    sources: request.sources,
    previewHash: preview.previewHash,
  };
  await expect(
    createWorkflowRuntime().start({ ...request, handoff }),
  ).rejects.toThrow(/connected/);
  let current = await runtime.start({ ...request, handoff });
  await expect(
    runtime.submit(request.location, {
      status: "succeeded",
      summary: "override",
      actionId: current.pendingAction!.id,
      routing: { "phase-entry": "fresh" },
    }),
  ).rejects.toThrow(/runtime/);
  current = await step(current);
  expect(current.currentNode).toBe("admit");
  current = await step(current);
  expect(current.currentNode, JSON.stringify(current.blockers)).toBe("combine");
  expect(current.decisionReceipts).toEqual([]);
  expect(current.artifactVersions[0].producer.runId).toBe("target");
  const lineage = runProvenance(
    (await runtime.projectState(request.location))!,
  );
  const imported = lineage.records.find(
    (record) => record.kind === "admission",
  );
  expect(imported?.parents.length).toBeGreaterThan(0);
  expect(
    lineage.records.some(
      (record) =>
        record.kind === "artifact" && record.parents.includes(imported!.id),
    ),
  ).toBe(true);
  expect(JSON.stringify(lineage)).not.toContain('"example"');
  expect(JSON.stringify(current)).not.toContain('"example"');
  for (const expected of [
    "combine",
    "accept",
    "prepare",
    "authorize",
    "produce",
  ]) {
    expect(current.currentNode, JSON.stringify(current.blockers)).toBe(
      expected,
    );
    current = await step(current);
  }
  expect(current.disposition).toBe("done");
  expect(current.decisionReceipts.map((item) => item.decisionId)).toEqual([
    "accept",
    "authorize",
  ]);
  await expect(
    previewPhaseHandoff(
      { ...request, location: location("next"), sources: ["target"] },
      host,
    ),
  ).rejects.toThrow(/fresh/);
});
it("refuses duplicates and drift between confirmation and admission", async () => {
  await source("alpha");
  const request = {
    protocol: normalizeWorkflow(definition()).protocol,
    location: location("target"),
    sources: ["alpha"],
  };
  await expect(
    previewPhaseHandoff({ ...request, sources: ["alpha", "alpha"] }, host),
  ).rejects.toThrow(/duplicate/);
  const preview = await previewPhaseHandoff(request, host);
  const started = await runtime.start({
    ...request,
    handoff: { sources: request.sources, previewHash: preview.previewHash },
  });
  const admission = await step(started);
  await fs.writeFile(path.join(root("alpha"), "files/seal.json"), "{}");
  await expect(step(admission)).rejects.toThrow(/drift/);
  expect((await runtime.inspect(request.location))?.currentNode).toBe("admit");
  await expect(
    fs.stat(path.join(root("target"), "files/admit.json")),
  ).rejects.toMatchObject({ code: "ENOENT" });
});
