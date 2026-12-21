import { afterEach, beforeEach, expect, it } from "vitest";
import { spawn } from "node:child_process";
import { fileURLToPath } from "node:url";
import { choiceEligibilityBlockers } from "../src/workflow-runtime/approval-requirements.js";
import { readRunState } from "../src/engine/state.js";
import { collectPhaseInputs } from "../src/workflow-runtime/phase-admission.js";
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

import { phaseDefinition as definition } from "./fixtures/phase-contract.js";
import {
  clearWorkflowTransitionFaultForTests,
  setWorkflowTransitionFaultForTests,
} from "../src/workflow-runtime/transition-journal.js";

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
    runId: current.runId,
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
  const evidence: Record<string, unknown> = {};
  if (node === "combine") {
    const material = JSON.parse(
      await fs.readFile(
        path.join(root(current.runId), "files/admit.json"),
        "utf8",
      ),
    );
    const conflicts = material.reconciliation.conflicts;
    if (conflicts.length)
      evidence.phaseDispositions = conflicts.map(
        (item: { boundary: string; variants: string[] }) => ({
          ...item,
          disposition: "keep-distinct",
        }),
      );
  }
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
    ...(Object.keys(evidence).length ? { evidence } : {}),
    ...(Object.keys(artifacts).length ? { artifacts } : {}),
  });
}
async function source(id: string, input = definition()) {
  let current = await runtime.start({
    protocol: normalizeWorkflow(input).protocol,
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
it("rejects a replacement policy, missing producer or retired seal before import", async () => {
  await source("producer");
  const protocol = normalizeWorkflow(definition()).protocol;
  const request = {
    protocol,
    location: location("reuser"),
    sources: ["producer"],
  };
  const report = (await runtime.readReport(location("producer")))!;
  const runRoot = root("producer");
  const state = await readRunState(runRoot);
  const before = await hashDirectory(runRoot);
  const verify = async () =>
    collectPhaseInputs(
      request,
      report.continuation.execution.protocolHash,
      host,
      async () => ({ report, state, runRoot }),
      true,
    );
  await expect(verify()).resolves.toHaveProperty("preview");
  const original = structuredClone(state.workflowRuntime!);
  const version = original.artifactVersions.find(
    (item) => item.artifactId === "seal.data",
  )!;
  expect(version).toBeDefined();
  state.workflowRuntime!.visits = original.visits.filter(
    (visit) => visit.attemptId !== version.producer.attemptId,
  );
  await expect(verify()).rejects.toThrow(/sealed artifact/);
  state.workflowRuntime = structuredClone(original);
  state.workflowRuntime.decisionReceipts.at(-1)!.upstreamReturn = {
    destination: "draft",
    remaining: 0,
    supersededAttempts: [version.producer.attemptId],
  } as NonNullable<
    (typeof original.decisionReceipts)[number]["upstreamReturn"]
  >;
  await expect(verify()).rejects.toThrow(/sealed artifact/);
  state.workflowRuntime = structuredClone(original);
  const sealed = state.workflowRuntime.visits.find(
    (item) => item.attemptId === version.producer.attemptId,
  )!;
  delete sealed.outcomes.at(-1)!.evidence!.phaseSeals;
  await expect(verify()).rejects.toThrow(/native Phase seal/);
  state.workflowRuntime = structuredClone(original);
  request.protocol.phaseHandoffs!.intake.maxBytes -= 1;
  await expect(verify()).rejects.toThrow(/seal/);
  expect(await hashDirectory(runRoot)).toBe(before);
});
it("keeps the fresh return budget on the source side of admission", async () => {
  await source("original");
  const protocol = normalizeWorkflow(definition()).protocol;
  const request = {
    protocol,
    location: location("consumer"),
    sources: ["original"],
  };
  const { previewHash } = await previewPhaseHandoff(request, host);
  const initial = await runtime.start({
    ...request,
    handoff: { sources: request.sources, previewHash },
  });
  const combined = await step(await step(initial));
  const state = await readRunState(root("consumer"));
  const decision = {
    id: "return-to-draft",
    label: "Correct original draft",
    to: "draft",
  };
  const blocked = await choiceEligibilityBlockers(
    root("consumer"),
    protocol,
    state.runtimeIdentity!.nodeToStep,
    "accept",
    decision,
    state.workflowRuntime,
  );
  expect(blocked).toEqual([
    "Imported evidence must be corrected in a new source Run",
  ]);
  expect((await runtime.inspect(request.location))?.revision).toBe(
    combined.revision,
  );
  for (const target of ["dispatch", "admit", "combine", "accept"]) {
    const invalid = structuredClone(protocol);
    invalid.edges.push({
      from: "authorize",
      to: target,
      condition: "success",
      maxReturns: 1,
    });
    const { validatePhaseHandoffs } =
      await import("../src/workflow/phase-handoffs.js");
    expect(() => validatePhaseHandoffs(invalid)).toThrow(/bypass|dispatch/);
  }
});
it("requires a review before every route to a boundary", () => {
  const input = definition();
  input.routing!.transitions.push({
    from: "draft",
    to: "seal",
    condition: "success",
  });
  expect(() => normalizeWorkflow(input)).toThrow();
});
it("continues only with a fresh authorization at the source boundary", async () => {
  let current = await runtime.start({
    protocol: normalizeWorkflow(definition()).protocol,
    location: location("continued"),
  });
  for (const expected of [
    "dispatch",
    "draft",
    "review",
    "seal",
    "prepare",
    "authorize",
    "produce",
  ]) {
    expect(current.currentNode).toBe(expected);
    current = await step(current);
  }
  expect(current.disposition).toBe("done");
  expect(current.decisionReceipts.map((entry) => entry.decisionId)).toEqual([
    "review",
    "authorize",
  ]);
  await expect(
    previewPhaseHandoff(
      {
        protocol: normalizeWorkflow(definition()).protocol,
        location: location("next"),
        sources: ["continued"],
      },
      host,
    ),
  ).rejects.toThrow(/terminal/);
});
it("rejects absent, repeated, excessive, foreign and revoked selections", async () => {
  const request = {
    protocol: normalizeWorkflow(definition()).protocol,
    location: location("receiver"),
    sources: ["one", "two"],
  };
  for (const sources of [
    [],
    ["one", "two", "three"],
    ["one", "one"],
    ["receiver"],
    ["../one"],
  ])
    await expect(
      previewPhaseHandoff({ ...request, sources }, host),
    ).rejects.toThrow();
  await source("one");
  await source("two");
  await expect(
    previewPhaseHandoff(request, {
      attest: async (runId, report) => ({
        ...(await host.attest(runId, report)),
        workflowId: runId,
      }),
    }),
  ).rejects.toThrow(/incompatible/);
  await expect(
    previewPhaseHandoff(request, {
      attest: async (runId, report) => ({
        ...(await host.attest(runId, report)),
        registrationId: "same",
      }),
    }),
  ).rejects.toThrow(/duplicate/);
  await expect(
    previewPhaseHandoff(request, {
      attest: async () => {
        throw Error("revoked");
      },
    }),
  ).rejects.toThrow(/revoked/);
  const preview = await previewPhaseHandoff(request, host);
  expect(preview.reconciliation.conflicts.map((item) => item.boundary)).toEqual(
    ["reviewed"],
  );
  expect(JSON.stringify(preview)).not.toContain("example");
  const directory = path.join(root("one"), ".badger", "phase-seals");
  const entries = await fs.readdir(directory);
  expect(entries).toHaveLength(1);
  await fs.writeFile(path.join(directory, entries[0]), "{}");
  await expect(previewPhaseHandoff(request, host)).rejects.toThrow(/drift/);
});
it("fences retries, interrupted admission and local candidate changes", async () => {
  await source("before");
  const request = {
    protocol: normalizeWorkflow(definition()).protocol,
    location: location("after"),
    sources: ["before"],
  };
  const sourceHash = await hashDirectory(root("before"));
  const preview = await previewPhaseHandoff(request, host);
  const handoff = {
    previewHash: preview.previewHash,
    sources: request.sources,
    requestId: "start",
  };
  const started = await runtime.start({ ...request, handoff });
  expect(await runtime.start({ ...request, handoff })).toEqual(started);
  await expect(
    runtime.start({
      ...request,
      handoff: { ...handoff, previewHash: "0".repeat(64) },
    }),
  ).rejects.toThrow(/conflict/i);
  const admission = await step(started);
  const targetFile = path.join(root("after"), "files", "admit.json");
  await fs.mkdir(path.dirname(targetFile), { recursive: true });
  await fs.writeFile(targetFile, "{}");
  await expect(step(admission)).rejects.toThrow(/conflict/);
  expect(
    (await runtime.inspect(request.location))?.artifactVersions,
  ).toHaveLength(0);
  await fs.unlink(targetFile);
  const accepted = await step(admission);
  expect(accepted.artifactVersions).toHaveLength(1);
  expect(accepted.artifactVersions[0].producer).toMatchObject({
    runId: "after",
    nodeId: "admit",
    attemptId: admission.attemptId,
    actionId: admission.pendingAction!.id,
    revision: admission.revision,
  });
  expect(await hashDirectory(root("before"))).toBe(sourceHash);
  await fs.rename(root("before"), root("unavailable"));
  expect((await runtime.start({ ...request, handoff })).revision).toBe(
    accepted.revision,
  );
  const reviewed = await step(await step(accepted));
  expect(reviewed.currentNode).toBe("prepare");
  await fs.writeFile(path.join(root("after"), "files", "combine.json"), "{}");
  const changed = await step(reviewed).catch(() => null);
  expect(changed?.currentNode).not.toBe("authorize");
  expect(
    (await runtime.inspect(request.location))?.decisionReceipts.some(
      (receipt) => receipt.decisionId === "authorize",
    ),
  ).toBe(false);
});

function journalProfile(): WorkflowInput["capabilities"] {
  return {
    version: 3,
    features: [
      "conditional-routing",
      "revisioned-attempts",
      "versioned-artifacts",
      "decision-nodes",
      "verified-phase-handoffs",
    ],
    durability: {
      version: 1,
      capabilities: ["revision-fences", "transition-journal"],
      bounds: {
        runStateBytes: 262144,
        pendingActionBytes: 262144,
        trajectoryBytes: 8388608,
        artifactsBytes: 1048576,
        claimBytes: 16384,
        transitionJournalBytes: 1048576,
      },
      schemaVersions: {
        runState: 1,
        pendingAction: 1,
        trajectory: 1,
        artifacts: 1,
        revisionClaim: 1,
        transitionJournal: 1,
      },
      findingCatalogVersion: 1,
    },
  };
}
it.each(["journal-prepared", "commit-evidence-written", "journal-cleared"])(
  "recovers after SIGKILL at %s with the source offline",
  async (phase) => {
    const input = definition();
    input.capabilities = journalProfile();
    await source("crash-source", input);
    const protocol = normalizeWorkflow(input).protocol;
    const request = {
      protocol,
      location: location("crash-target"),
      sources: ["crash-source"],
    };
    const preview = await previewPhaseHandoff(request, host);
    const protocolPath = path.join(projectRoot, "phase-crash-protocol.json");
    await fs.writeFile(protocolPath, JSON.stringify(protocol));
    const fixturePath = fileURLToPath(
      new URL("./fixtures/phase-admission-crash.mjs", import.meta.url),
    );
    const child = spawn(
      process.execPath,
      [
        fixturePath,
        projectRoot,
        protocolPath,
        "crash-source",
        preview.previewHash,
        phase,
      ],
      { stdio: ["ignore", "pipe", "pipe"] },
    );
    const output: string[] = [];
    child.stderr.on("data", (chunk) => output.push(String(chunk)));
    child.stdout.on("data", (chunk) => output.push(String(chunk)));
    const result = await new Promise<{
      code: number | null;
      signal: NodeJS.Signals | null;
    }>((resolve) =>
      child.once("exit", (code, signal) => resolve({ code, signal })),
    );
    expect(result.signal, output.join("")).toBe("SIGKILL");
    await fs.rename(root("crash-source"), root("offline"));
    const recovered = await runtime.recover(request.location);
    expect(recovered.currentNode).toBe("combine");
    expect(recovered.artifactVersions).toHaveLength(1);
    expect(recovered.artifactVersions[0].producer).toMatchObject({
      runId: "crash-target",
      nodeId: "admit",
    });
    await expect(runtime.recover(request.location)).resolves.toEqual(recovered);
  },
  30000,
);
it.each([
  "journal-prepared",
  "commit-evidence-written",
  "journal-clearance",
] as const)(
  "recovers the single admitted producer after %s",
  async (phase) => {
    const input = definition();
    input.capabilities = journalProfile();
    await source("original", input);
    const request = {
      protocol: normalizeWorkflow(input).protocol,
      location: location("recover-admission"),
      sources: ["original"],
    };
    const preview = await previewPhaseHandoff(request, host);
    const handoff = {
      sources: request.sources,
      previewHash: preview.previewHash,
    };
    const pending = await step(await runtime.start({ ...request, handoff }));
    expect(pending.currentNode).toBe("admit");
    try {
      setWorkflowTransitionFaultForTests({ phase });
      await expect(step(pending)).rejects.toThrow(
        "deterministic workflow transition fault",
      );
    } finally {
      clearWorkflowTransitionFaultForTests();
    }
    await fs.rename(root("original"), root("offline"));
    const recovered = await runtime.recover(request.location);
    expect(recovered.currentNode).toBe("combine");
    expect(recovered.artifactVersions).toHaveLength(1);
    expect(recovered.artifactVersions[0].producer).toMatchObject({
      nodeId: "admit",
      runId: "recover-admission",
      attemptId: pending.attemptId,
      actionId: pending.pendingAction!.id,
    });
    expect(await runtime.recover(request.location)).toEqual(recovered);
    expect(recovered.decisionReceipts).toEqual([]);
  },
  30000,
);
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
  await expect(
    runtime.submit(request.location, {
      actionId: current.pendingAction!.id,
      nodeId: "combine",
      revision: current.revision,
      attemptId: current.attemptId!,
      cycleId: current.cycleId,
      execution: current.execution,
      status: "succeeded",
      summary: "omit conflicts",
    }),
  ).rejects.toThrow(/Unresolved Phase reconciliation/);
  expect((await runtime.inspect(request.location))?.revision).toBe(
    current.revision,
  );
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
