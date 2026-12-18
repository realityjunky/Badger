import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createHash, generateKeyPairSync, sign } from "node:crypto";
import { pathToFileURL } from "node:url";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import {
  createWorkflowVerificationReceipt,
  parseWorkflowVerificationReceipt,
  workflowVerificationReceiptHash,
  workflowVerifierSigningPayload,
} from "../src/workflow-runtime/verification-receipts.js";
import {
  projectWorkflowHandoff,
  projectWorkflowState,
} from "../src/workflow-runtime/index.js";
import { createWorkflowRuntime } from "../src/workflow-runtime/public.js";
import {
  bindFindingVerifier,
  verifyFindingReceipt,
} from "../src/authoring/finding-verification.js";
import { normalizeWorkflow } from "../src/workflow/contract.js";
import { generatePackage } from "../src/factory/generate.js";
import {
  certifyWorkflowExecution,
  workflowExecutionBlockers,
} from "../src/eval/workflow-execution.js";
import { checkerEvidenceProblems } from "../src/factory/checker-outcomes.js";
import { evaluatePackage } from "../src/eval/run.js";
import { reviewState } from "../src/publish/lifecycle.js";
import { hashDirectory } from "../src/util.js";
import { readRunState } from "../src/engine/state.js";
import {
  readWorkflowVerificationReceipt,
  workflowVerificationReceiptPath,
} from "../src/workflow-runtime/verification-receipts.js";
import { createWorkflowContentSnapshotPolicy } from "../src/workflow-runtime/snapshots.js";
import {
  clearWorkflowTransitionFaultForTests,
  setWorkflowTransitionFaultForTests,
} from "../src/workflow-runtime/transition-journal.js";
import type {
  FactoryPlan,
  CreatorState,
  FactoryProposal,
  WorkflowInput,
  WorkflowProtocol,
} from "../src/types.js";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import type { WorkflowDurabilityProfile } from "../src/types.js";

const profile: WorkflowDurabilityProfile = {
  version: 1,
  capabilities: [
    "mutation-locks",
    "revision-fences",
    "transition-journal",
    "verification-receipts",
  ],
  bounds: {
    runStateBytes: 256 * 1024,
    pendingActionBytes: 256 * 1024,
    trajectoryBytes: 8 * 1024 * 1024,
    artifactsBytes: 1024 * 1024,
    claimBytes: 16 * 1024,
    transitionJournalBytes: 1024 * 1024,
    runLockBytes: 16 * 1024,
    verificationReceiptBytes: 256 * 1024,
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
  verificationPolicy: {
    maxSummaryBytes: 1024,
    maxEvidenceBytes: 2048,
  },
};

const hash = "a".repeat(64);
const execution = {
  protocolHash: hash,
  packageHash: hash,
  snapshotHash: hash,
  nodeToStep: { check: "step-check" },
  capabilityVersion: 3 as const,
  resolverHash: hash,
  findingCatalogVersion: 1 as const,
  durabilityProfile: profile,
};
const execFileAsync = promisify(execFile);

describe("Workflow Verification Receipt contract", () => {
  it("creates a canonical runtime-issued receipt with bounded evidence", () => {
    const receipt = createWorkflowVerificationReceipt(
      {
        proposal: {
          kind: "automated-check",
          status: "passed",
          verifierSubject: "verifier",
          provider: "local-check",
          evidence: {
            summary: "checked /tmp/project with token=hidden",
            outputHash: hash,
            durationMs: 12,
            truncated: false,
          },
        },
        requirementId: "guardrail-check",
        role: "workflow-completion",
        runId: "receipt-run",
        revision: 0,
        actionId: "action-1",
        nodeId: "check",
        cycleId: null,
        attemptId: "attempt-1",
        execution,
        protocolHash: hash,
        packageHash: hash,
        snapshotHash: hash,
        scope: { artifacts: [], evidence: [] },
        contentSnapshotHash: null,
        now: new Date("2026-09-01T12:00:00.000Z"),
      },
      profile,
    );

    expect(receipt).toMatchObject({
      kind: "workflow-verification-receipt",
      receiptKind: "automated-check",
      status: "passed",
      requirementId: "guardrail-check",
      revision: 0,
      issuedAt: "2026-09-01T12:00:00.000Z",
      scopeHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      evidenceHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      receiptHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      receiptId: expect.stringMatching(/^verification-receipt-[a-f0-9]{24}$/u),
      evidence: {
        summary: "checked [PATH] with token=[REDACTED]",
        truncated: false,
      },
    });
    expect(receipt.receiptHash).toBe(workflowVerificationReceiptHash(receipt));
    expect(parseWorkflowVerificationReceipt(receipt, profile)).toEqual(receipt);
  });

  it("redacts and truncates provider summaries before storage", () => {
    const boundedProfile: WorkflowDurabilityProfile = {
      ...structuredClone(profile),
      verificationPolicy: {
        maxSummaryBytes: 64,
        maxEvidenceBytes: 256,
      },
    };
    const receipt = createWorkflowVerificationReceipt(
      {
        proposal: {
          kind: "static-inspection",
          status: "passed",
          verifierSubject: "verifier",
          provider: "provider",
          evidence: {
            summary: `${"x".repeat(200)} token=hidden`,
            outputHash: hash,
            durationMs: 2,
            truncated: false,
          },
        },
        requirementId: "guardrail-check",
        role: "workflow-completion",
        runId: "receipt-run",
        revision: 0,
        actionId: "action-1",
        nodeId: "check",
        cycleId: null,
        attemptId: "attempt-1",
        execution,
        protocolHash: hash,
        packageHash: hash,
        snapshotHash: hash,
        scope: { artifacts: [], evidence: [] },
        contentSnapshotHash: null,
      },
      boundedProfile,
    );

    expect(
      Buffer.byteLength(receipt.evidence.summary, "utf8"),
    ).toBeLessThanOrEqual(64);
    expect(receipt.evidence.summary).not.toContain("token=hidden");
    expect(receipt.evidence.truncated).toBe(true);
    expect(parseWorkflowVerificationReceipt(receipt, boundedProfile)).toEqual(
      receipt,
    );
  });

  it("rejects non-canonical or unsupported receipt records", () => {
    const receipt = createWorkflowVerificationReceipt(
      {
        proposal: {
          kind: "manual-evidence",
          status: "passed",
          verifierSubject: "verifier",
          provider: "provider",
          evidence: {
            summary: "manual evidence",
            outputHash: hash,
            durationMs: 1,
            truncated: false,
          },
        },
        requirementId: "guardrail-check",
        role: "workflow-completion",
        runId: "receipt-run",
        revision: 0,
        actionId: "action-1",
        nodeId: "check",
        cycleId: null,
        attemptId: "attempt-1",
        execution,
        protocolHash: hash,
        packageHash: hash,
        snapshotHash: hash,
        scope: { artifacts: [], evidence: [] },
        contentSnapshotHash: null,
      },
      profile,
    );

    expect(() =>
      parseWorkflowVerificationReceipt(
        { ...receipt, unsupported: true },
        profile,
      ),
    ).toThrow("unknown field unsupported");
    expect(() =>
      parseWorkflowVerificationReceipt(
        { ...receipt, receiptHash: hash },
        profile,
      ),
    ).toThrow("receiptId is invalid");
  });

  it.each([
    ["automated-check", "passed"],
    ["static-inspection", "failed"],
    ["manual-evidence", "skipped"],
    ["manual-evidence", "blocked"],
  ] as const)("accepts %s receipts with %s status", (kind, status) => {
    const receipt = createWorkflowVerificationReceipt(
      {
        proposal: {
          kind,
          status,
          verifierSubject: "verifier",
          provider: "provider",
          evidence: {
            summary: "not passed",
            outputHash: hash,
            durationMs: 0,
            truncated: false,
          },
        },
        requirementId: "guardrail-check",
        role: "workflow-completion",
        runId: "receipt-run",
        revision: 0,
        actionId: "action-1",
        nodeId: "check",
        cycleId: null,
        attemptId: "attempt-1",
        execution,
        protocolHash: hash,
        packageHash: hash,
        snapshotHash: hash,
        scope: { artifacts: [], evidence: [] },
        contentSnapshotHash: null,
      },
      profile,
    );

    expect(receipt.receiptKind).toBe(kind);
    expect(receipt.status).toBe(status);
  });

  describe("public WorkflowRuntime enforcement", () => {
    let root: string;
    let runRoot: string;

    beforeEach(async () => {
      root = await fs.mkdtemp(
        path.join(os.tmpdir(), "badger-workflow-receipt-runtime-"),
      );
      runRoot = path.join(root, "run");
      await fs.mkdir(runRoot);
    });

    afterEach(async () => {
      clearWorkflowTransitionFaultForTests();
      await fs.rm(root, { recursive: true, force: true });
    });

    function node(
      id: string,
      guardrails: WorkflowInput["customNodes"][number]["guardrails"] = [],
    ): WorkflowInput["customNodes"][number] {
      return {
        id,
        label: id,
        kind: "action",
        responsibility: `Run ${id}.`,
        implementation: {
          skill: `${id}-skill`,
          operation: "default",
          scope: "main",
        },
        operations: ["require", "augment", "disable"],
        outputSchemas: [],
        guardrails,
      };
    }

    function protocol(): WorkflowProtocol {
      const input: WorkflowInput = {
        kind: "workflow-kernel",
        name: "verification-receipt-workflow",
        goal: "Require a fresh verification receipt.",
        capabilities: {
          version: 3,
          features: ["conditional-routing", "revisioned-attempts"],
          durability: structuredClone(profile),
        },
        customNodes: [
          node("check", [
            {
              id: "verified",
              label: "Verification receipt",
              validation: "semantic",
              verification: {
                role: "workflow-check",
                kind: "automated-check",
              },
            },
          ]),
          node("finish"),
        ],
      };
      return normalizeWorkflow(input).protocol;
    }

    function snapshotProtocol(): WorkflowProtocol {
      const snapshotProfile: WorkflowDurabilityProfile = {
        ...structuredClone(profile),
        capabilities: [...profile.capabilities, "content-snapshots"],
        bounds: {
          ...profile.bounds,
        },
        schemaVersions: {
          ...profile.schemaVersions,
          contentSnapshot: 1,
        },
        snapshotPolicy: createWorkflowContentSnapshotPolicy({
          provider: "physical-tree",
          include: ["input.txt"],
        }),
      };
      const value = protocol();
      value.name = "verification-receipt-snapshot-workflow";
      value.capabilities = {
        ...value.capabilities!,
        features: [...value.capabilities!.features],
        durability: snapshotProfile,
      };
      const guardrail = value.nodes[0].guardrails[0];
      guardrail.verification = {
        ...guardrail.verification!,
        requireContentSnapshot: true,
      };
      return value;
    }

    function artifactProtocol(): WorkflowProtocol {
      const value = protocol();
      value.name = "verification-receipt-artifact-workflow";
      value.nodes[0].outputSchemas = ["check-output"];
      value.nodes[0].guardrails[0].verification = {
        ...value.nodes[0].guardrails[0].verification!,
        scope: {
          artifacts: [{ id: "check-output.result", required: true }],
        },
      };
      value.outputSchemas = [
        {
          id: "check-output",
          description: "Checked output.",
          artifacts: [
            {
              id: "result",
              kind: "file",
              required: true,
              paths: ["artifacts/result.txt"],
              validations: ["artifact-exists"],
              lifetime: "run",
            },
          ],
          evidence: [],
        },
      ];
      value.capabilities = {
        ...value.capabilities!,
        features: [...value.capabilities!.features, "versioned-artifacts"],
      };
      return value;
    }

    function decisionProtocol(): WorkflowProtocol {
      const value = protocol();
      value.name = "verification-receipt-decision-workflow";
      value.nodes[0].kind = "decision";
      value.nodes[0].decision = {
        id: "verification-review",
        question: "Is the verification acceptable?",
        choices: [{ id: "accept", label: "Accept", to: "finish" }],
      };
      value.edges = [{ from: "finish", to: null, condition: "success" }];
      return value;
    }

    it("only accepts a signed result for the pinned verifier and exact action", async () => {
      const { publicKey, privateKey } = generateKeyPairSync("ed25519");
      const pin = {
        sha256: "b".repeat(64),
        publicKey: publicKey
          .export({ format: "der", type: "spki" })
          .toString("hex"),
      };
      const value = protocol();
      value.nodes[0].guardrails[0].verification!.verifierPin = pin;
      const runtime = createWorkflowRuntime();
      const started = await runtime.start({
        protocol: value,
        runRoot,
        runId: "pinned-verifier-run",
      });
      const context = {
        runId: started.runId,
        actionId: started.pendingAction!.id,
        revision: started.revision,
        nodeId: "check",
        execution: started.execution,
        attemptId: started.attemptId!,
        cycleId: started.cycleId,
      };
      const proposal = {
        kind: "automated-check" as const,
        status: "passed" as const,
        verifierSubject: "trusted-checker",
        provider: "verified-fixture",
        evidence: {
          summary: "Checked fixture.",
          outputHash: hash,
          durationMs: 1,
          truncated: false,
        },
      };
      const result = {
        ...context,
        status: "succeeded" as const,
        summary: "Verified fixture.",
        verification: proposal,
      };
      const unsigned = await runtime.submit(runRoot, result);
      expect(unsigned.disposition).toBe("blocked");
      expect(unsigned.blockers.join(" ")).toContain(
        "pinned verifier signature",
      );
      expect(unsigned.revision).toBe(started.revision);
      const receipt = createWorkflowVerificationReceipt(
        {
          ...context,
          proposal,
          requirementId: "verified",
          role: "workflow-check",
          protocolHash: started.execution.protocolHash,
          packageHash: started.execution.packageHash,
          snapshotHash: started.execution.snapshotHash,
          scope: { artifacts: [], evidence: [] },
          contentSnapshotHash: null,
        },
        profile,
      );
      const signature = sign(
        null,
        workflowVerifierSigningPayload(pin, receipt),
        privateKey,
      ).toString("hex");
      const wrongActionSignature = sign(
        null,
        workflowVerifierSigningPayload(pin, {
          ...receipt,
          actionId: "another-action",
        }),
        privateKey,
      ).toString("hex");
      const stale = await runtime.submit(runRoot, {
        ...result,
        verification: { ...proposal, verifierSignature: wrongActionSignature },
      });
      expect(stale.disposition).toBe("blocked");
      const changedEvidence = await runtime.submit(runRoot, {
        ...result,
        verification: {
          ...proposal,
          evidence: { ...proposal.evidence, outputHash: "c".repeat(64) },
          verifierSignature: signature,
        },
      });
      expect(changedEvidence.disposition).toBe("blocked");
      const advanced = await runtime.submit(runRoot, {
        ...result,
        verification: { ...proposal, verifierSignature: signature },
      });
      expect(advanced.currentNode).toBe("finish");
      const receipts = (await runtime.recover(runRoot)).verificationReceipts!;
      expect(receipts).toHaveLength(1);
      const stored = await readWorkflowVerificationReceipt(
        runRoot,
        receipts[0].receiptHash,
        profile,
      );
      const binding = await bindFindingVerifier(value, {
        nodeId: "check",
        requirementId: "verified",
      });
      expect(verifyFindingReceipt(binding, hash, stored)).toBe(
        receipts[0].receiptHash,
      );
      expect(() =>
        verifyFindingReceipt(binding, "f".repeat(64), stored),
      ).toThrow(/target digest/);
      expect(() => verifyFindingReceipt(binding, pin.sha256, stored)).toThrow(
        /target digest/,
      );
      expect(() =>
        verifyFindingReceipt(
          { ...binding, role: "different-check" },
          hash,
          stored,
        ),
      ).toThrow(/approved check/);
    });

    it("requires and durably projects a passed receipt", async () => {
      const runtime = createWorkflowRuntime();
      const started = await runtime.start({
        protocol: protocol(),
        runRoot,
        runId: "receipt-runtime-run",
      });

      const blocked = await runtime.submit(runRoot, {
        actionId: started.pendingAction!.id,
        runId: started.runId,
        revision: started.revision,
        nodeId: started.currentNode,
        execution: started.execution,
        status: "succeeded",
        summary: "Check completed.",
      });
      expect(blocked.disposition).toBe("blocked");
      expect(
        blocked.findings.some(
          (finding) => finding.code === "verification-receipt-required",
        ),
      ).toBe(true);
      expect((await readRunState(runRoot))?.workflowRuntime?.revision).toBe(0);

      const advanced = await runtime.submit(runRoot, {
        actionId: started.pendingAction!.id,
        runId: started.runId,
        revision: started.revision,
        nodeId: started.currentNode,
        execution: started.execution,
        status: "succeeded",
        summary: "Check completed.",
        evidence: {
          verification: {
            evidence: { summary: "raw-provider-marker" },
          },
        },
        verification: {
          kind: "automated-check",
          status: "passed",
          verifierSubject: "test-verifier",
          provider: "test-provider",
          evidence: {
            summary: "bounded check summary",
            outputHash: hash,
            durationMs: 4,
            truncated: false,
          },
        },
      });

      expect(advanced.disposition).toBe("continue");
      expect(advanced.verificationReceipts).toHaveLength(1);
      expect(advanced.verificationReceipts[0]).toMatchObject({
        receiptKind: "automated-check",
        status: "passed",
        requirementId: "verified",
        role: "workflow-check",
        runId: "receipt-runtime-run",
        revision: 0,
      });
      const receipt = await readWorkflowVerificationReceipt(
        runRoot,
        advanced.verificationReceipts[0].receiptHash,
        profile,
      );
      expect(receipt?.evidence).toEqual({
        summary: "bounded check summary",
        outputHash: hash,
        durationMs: 4,
        truncated: false,
      });
      expect(JSON.stringify(advanced.visits)).not.toContain(
        "raw-provider-marker",
      );
      expect(
        (await projectWorkflowState(runRoot))?.verificationReceipts,
      ).toEqual(advanced.verificationReceipts);
      expect(
        (await projectWorkflowHandoff(protocol(), advanced))
          .verificationReceipts,
      ).toEqual(advanced.verificationReceipts);
      expect((await runtime.recover(runRoot)).verificationReceipts).toEqual(
        advanced.verificationReceipts,
      );
    });

    it("blocks receipt creation when the bound content snapshot drifts", async () => {
      const runtime = createWorkflowRuntime();
      const snapshotWorkflow = snapshotProtocol();
      await fs.writeFile(path.join(runRoot, "input.txt"), "initial\n", "utf8");
      const started = await runtime.start({
        protocol: snapshotWorkflow,
        runRoot,
        runId: "receipt-snapshot-run",
      });
      await fs.writeFile(path.join(runRoot, "input.txt"), "drift\n", "utf8");

      const blocked = await runtime.submit(runRoot, {
        actionId: started.pendingAction!.id,
        runId: started.runId,
        revision: started.revision,
        nodeId: started.currentNode,
        execution: started.execution,
        status: "succeeded",
        summary: "Check completed.",
        verification: {
          kind: "automated-check",
          status: "passed",
          verifierSubject: "test-verifier",
          provider: "test-provider",
          evidence: {
            summary: "bounded check summary",
            outputHash: hash,
            durationMs: 4,
            truncated: false,
          },
        },
      });

      expect(blocked.disposition).toBe("blocked");
      expect(blocked.findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "verification-receipt-stale" }),
        ]),
      );
      expect((await readRunState(runRoot))?.workflowRuntime?.revision).toBe(0);
      expect(blocked.verificationReceipts).toHaveLength(0);
    });

    it("binds a passed receipt to the exact accepted artifact version", async () => {
      const runtime = createWorkflowRuntime();
      const started = await runtime.start({
        protocol: artifactProtocol(),
        runRoot,
        runId: "receipt-artifact-run",
      });
      const artifactPath = path.join(runRoot, "artifacts", "result.txt");
      await fs.mkdir(path.dirname(artifactPath), { recursive: true });
      await fs.writeFile(artifactPath, "result\n", "utf8");

      const advanced = await runtime.submit(runRoot, {
        actionId: started.pendingAction!.id,
        runId: started.runId,
        revision: started.revision,
        nodeId: started.currentNode,
        execution: started.execution,
        status: "succeeded",
        summary: "Artifact checked.",
        artifacts: { result: "artifacts/result.txt" },
        verification: {
          kind: "automated-check",
          status: "passed",
          verifierSubject: "test-verifier",
          provider: "test-provider",
          evidence: {
            summary: "artifact checked",
            outputHash: hash,
            durationMs: 5,
            truncated: false,
          },
        },
      });

      expect(advanced.disposition).toBe("continue");
      expect(advanced.verificationReceipts[0]?.candidateArtifacts).toEqual([
        expect.objectContaining({
          artifactId: "check-output.result",
          versionId: expect.stringMatching(/^artifact-version-/u),
          contentHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        }),
      ]);
      expect(advanced.verificationReceipts[0]?.scopeHash).toEqual(
        expect.stringMatching(/^[a-f0-9]{64}$/u),
      );
    });

    it.each(["failed", "skipped", "blocked"] as const)(
      "retains a %s receipt as audit evidence without treating it as a pass",
      async (status) => {
        const runtime = createWorkflowRuntime();
        const started = await runtime.start({
          protocol: protocol(),
          runRoot,
          runId: `receipt-${status}-run`,
        });

        const continued = await runtime.submit(runRoot, {
          actionId: started.pendingAction!.id,
          runId: started.runId,
          revision: started.revision,
          nodeId: started.currentNode,
          execution: started.execution,
          status: "failed",
          summary: "The check did not complete.",
          verification: {
            kind: "automated-check",
            status,
            verifierSubject: "test-verifier",
            provider: "test-provider",
            evidence: {
              summary: `check ${status}`,
              outputHash: hash,
              durationMs: 5,
              truncated: false,
            },
          },
        });

        expect(continued.verificationReceipts).toHaveLength(1);
        expect(continued.verificationReceipts[0]?.status).toBe(status);
        expect(continued.disposition).toBe("continue");
        expect(continued.pendingAction?.retryOrdinal).toBe(1);
      },
    );

    it("keeps Verification Receipts separate from a Decision Receipt", async () => {
      const runtime = createWorkflowRuntime();
      const started = await runtime.start({
        protocol: decisionProtocol(),
        runRoot,
        runId: "receipt-decision-run",
      });
      expect(started.disposition).toBe("await-user");

      const completedDecision = await runtime.submit(runRoot, {
        kind: "decision",
        actionId: started.pendingAction!.id,
        runId: started.runId,
        revision: started.revision,
        nodeId: started.currentNode!,
        cycleId: started.cycleId,
        attemptId: started.attemptId!,
        choiceId: "accept",
        reviewer: { subject: "reviewer", authorities: ["review"] },
        execution: started.execution,
        verification: {
          kind: "automated-check",
          status: "passed",
          verifierSubject: "reviewer",
          provider: "review-provider",
          evidence: {
            summary: "manual review recorded",
            outputHash: hash,
            durationMs: 9,
            truncated: false,
          },
        },
      });

      expect(completedDecision.verificationReceipts).toHaveLength(1);
      expect(completedDecision.decisionReceipts).toHaveLength(1);
      expect(
        completedDecision.decisionReceipts[0]?.verificationReceiptIds,
      ).toEqual([completedDecision.verificationReceipts[0]?.receiptId]);
    });

    it("keeps receipt behavior equivalent for manual and standalone Runs", async () => {
      const runtime = createWorkflowRuntime();
      const standalone = {
        kind: "standalone" as const,
        projectRoot: path.join(root, "standalone-project"),
        runId: "receipt-parity-run",
      };
      const manualStarted = await runtime.start({
        protocol: protocol(),
        runRoot,
        runId: standalone.runId,
      });
      const standaloneStarted = await runtime.start({
        protocol: protocol(),
        location: standalone,
      });
      expect(standaloneStarted).toEqual(manualStarted);

      const submit = (
        target: typeof runRoot | typeof standalone,
        started: typeof manualStarted,
      ) =>
        runtime.submit(target, {
          actionId: started.pendingAction!.id,
          runId: started.runId,
          revision: started.revision,
          nodeId: started.currentNode,
          execution: started.execution,
          status: "succeeded",
          summary: "Check completed.",
          verification: {
            kind: "automated-check" as const,
            status: "passed" as const,
            verifierSubject: "test-verifier",
            provider: "test-provider",
            evidence: {
              summary: "bounded check summary",
              outputHash: hash,
              durationMs: 4,
              truncated: false,
            },
          },
        });
      const [manual, standaloneResult] = await Promise.all([
        submit(runRoot, manualStarted),
        submit(standalone, standaloneStarted),
      ]);

      expect(
        standaloneResult.verificationReceipts.map(
          ({ issuedAt: _issuedAt, ...receipt }) => receipt,
        ),
      ).toEqual(
        manual.verificationReceipts.map(
          ({ issuedAt: _issuedAt, ...receipt }) => receipt,
        ),
      );
      expect(standaloneResult.verificationReceipts[0]?.receiptHash).toMatch(
        /^[a-f0-9]{64}$/u,
      );
    });

    it("recovers a receipt and Run state after an interrupted transition", async () => {
      const runtime = createWorkflowRuntime();
      const started = await runtime.start({
        protocol: protocol(),
        runRoot,
        runId: "receipt-recovery-run",
      });
      setWorkflowTransitionFaultForTests({ phase: "record-write" });

      await expect(
        runtime.submit(runRoot, {
          actionId: started.pendingAction!.id,
          runId: started.runId,
          revision: started.revision,
          nodeId: started.currentNode,
          execution: started.execution,
          status: "succeeded",
          summary: "Check completed.",
          verification: {
            kind: "automated-check",
            status: "passed",
            verifierSubject: "test-verifier",
            provider: "test-provider",
            evidence: {
              summary: "recoverable check",
              outputHash: hash,
              durationMs: 6,
              truncated: false,
            },
          },
        }),
      ).rejects.toThrow("deterministic workflow transition fault");
      clearWorkflowTransitionFaultForTests();

      const blocked = await runtime.resume(runRoot);
      expect(blocked.disposition).toBe("blocked");
      expect(blocked.findings).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ code: "recovery-required" }),
        ]),
      );
      const runtimeBundle = path.resolve("assets/runtime/workflow-runtime.mjs");
      await execFileAsync(
        process.execPath,
        [
          "--input-type=module",
          "--eval",
          `const module = await import(${JSON.stringify(runtimeBundle)}); await module.createWorkflowRuntime().recover(${JSON.stringify(runRoot)});`,
        ],
        { cwd: root, env: process.env },
      );
      const recovered = await runtime.recover(runRoot);
      expect(recovered.disposition).toBe("continue");
      expect(recovered.revision).toBe(1);
      expect(recovered.verificationReceipts).toHaveLength(1);
      expect((await runtime.recover(runRoot)).verificationReceipts).toEqual(
        recovered.verificationReceipts,
      );
    });

    it("fails closed with a stable finding for missing or corrupt records", async () => {
      const runtime = createWorkflowRuntime();
      const started = await runtime.start({
        protocol: protocol(),
        runRoot,
        runId: "receipt-corrupt-run",
      });
      const advanced = await runtime.submit(runRoot, {
        actionId: started.pendingAction!.id,
        runId: started.runId,
        revision: started.revision,
        nodeId: started.currentNode,
        execution: started.execution,
        status: "succeeded",
        summary: "Check completed.",
        verification: {
          kind: "automated-check",
          status: "passed",
          verifierSubject: "test-verifier",
          provider: "test-provider",
          evidence: {
            summary: "corruption test",
            outputHash: hash,
            durationMs: 4,
            truncated: false,
          },
        },
      });
      const receiptPath = path.join(
        runRoot,
        workflowVerificationReceiptPath(
          advanced.verificationReceipts[0].receiptHash,
        ),
      );

      await fs.rm(receiptPath);
      try {
        await runtime.resume(runRoot);
        throw new Error("Expected missing receipt to fail");
      } catch (error) {
        expect((error as { finding?: { code?: string } }).finding?.code).toBe(
          "verification-receipt-invalid",
        );
      }

      await fs.writeFile(receiptPath, "{}\n", "utf8");
      try {
        await runtime.resume(runRoot);
        throw new Error("Expected corrupt receipt to fail");
      } catch (error) {
        expect((error as { finding?: { code?: string } }).finding?.code).toBe(
          "verification-receipt-invalid",
        );
      }
    });

    it("forwards verification proposals through a generated state adapter", async () => {
      const value = protocol();
      const generated = await generatePackage({
        destination: path.join(root, "generated-project", "generated"),
        projectRoot: root,
        plan: {
          schemaVersion: 1,
          goal: value.goal,
          skillCreatorIntent: "new-skill",
          skillSources: [],
          workflow: value as unknown as WorkflowInput,
          defaultLocale: "en",
        } satisfies FactoryPlan,
        proposal: {
          schemaVersion: 1,
          name: value.name,
          goal: value.goal,
          intent: "new-skill",
          planHash: hash,
          proposalHash: `${hash}-proposal`,
          workflow: value,
          candidates: [],
          blockers: [],
          warnings: [],
          canInitialize: true,
        } satisfies FactoryProposal,
      });
      const projectRoot = path.dirname(generated.packageRoot);
      const stateScript = path.join(
        generated.packageRoot,
        "scripts",
        "workflow-state.mjs",
      );
      const run = (args: string[]) =>
        execFileAsync(process.execPath, [stateScript, ...args], {
          cwd: projectRoot,
          env: process.env,
        });
      const initializedResult = await run([
        "init",
        "--run-root",
        path.join(projectRoot, "run"),
        "--run-id",
        "generated-receipt-run",
        "--json",
      ]);
      const initialized = JSON.parse(initializedResult.stdout) as {
        pendingAction: { id: string };
        runId: string;
        revision: number;
        execution: unknown;
      };
      const recorded = JSON.parse(
        (
          await run([
            "record",
            "check",
            JSON.stringify({
              verification: {
                kind: "automated-check",
                status: "passed",
                verifierSubject: "generated-verifier",
                provider: "generated-provider",
                evidence: {
                  summary: "generated receipt",
                  outputHash: hash,
                  durationMs: 3,
                  truncated: false,
                },
              },
            }),
            "--run-root",
            path.join(projectRoot, "run"),
            "--json",
          ])
        ).stdout,
      ) as {
        verificationReceipts: Array<{ receiptKind: string; status: string }>;
      };

      expect(initialized.pendingAction.id).toBeTruthy();
      expect(recorded.verificationReceipts).toEqual([
        expect.objectContaining({
          receiptKind: "automated-check",
          status: "passed",
        }),
      ]);
    });

    function certificationPackage(content: string) {
      const value = artifactProtocol();
      value.nodes[0].guardrails.push({
        id: "approved",
        label: "Check permission",
        validation: "semantic",
      });
      const outputs = ["settings", "result", "view", "draft", "review"];
      value.outputSchemas[0].artifacts = outputs.map((id) => ({
        id,
        kind: "file",
        required: id === "settings",
        paths: [id + ".txt"],
        validations: ["artifact-exists"],
        verification: "receipt",
        lifetime: "run",
        root: "outputs",
        requireCurrentAttempt: true,
      }));
      value.outputSchemas[0].externalRoots = {
        outputs: { description: "Synthetic approved outputs" },
      };
      value.outputSchemas[0].evidence = [{ id: "decision", required: true }];
      const requirement = value.nodes[0].guardrails[0].verification!;
      requirement.scope = {
        artifacts: [{ id: "check-output.settings", required: true }],
      };
      requirement.localChecker = {
        path: "implementation/approve.mjs",
        sha256: createHash("sha256").update(content).digest("hex"),
        verify: "verify",
        beforeNative: "authorize",
        resultArgument: "receipt",
        outcomes: ["accept", "skip"].map((id) => ({
          id,
          next: "finish",
          fixture: "sample",
          evidence: ["guardrail:check.approved", "check-output.decision"],
          artifacts: (id === "accept" ? outputs : ["settings"]).map(
            (key) => "check-output." + key,
          ),
        })),
      };
      return value;
    }

    const approvalModule = `
      import assert from "node:assert/strict";
      import {writeFile, readFile} from "node:fs/promises";
      export function authorize({run, approval}) {
        assert.equal(run.attemptId, approval.attempt);
        return approval.choice;
      }
      export function sample({run, roots, outcome}) {
        return {
          input: {approval: {attempt:run.attemptId,choice:outcome}},
          staleInput: {approval: {attempt:"prior",choice:outcome}},
          async executeNative(choice) {
            const files = choice === "accept" ? ["settings","result","view","draft","review"] : ["settings"];
            for (const file of files)
              await writeFile(roots.outputs+"/"+file+".txt",choice,{flag:"wx"});
            return {files,choice,attempt:run.attemptId};
          }
        };
      }
      export async function verify(args) {
        const choice = authorize(args);
        assert.equal(args.receipt.choice,choice);
        assert.equal(args.receipt.attempt,args.run.attemptId);
        assert.equal(await readFile(args.outputs+"/settings.txt","utf8"),choice);
        const artifacts = Object.fromEntries(args.receipt.files.map(file => [file,file+".txt"]));
        return {artifacts, evidence: {checkerOutcome:choice,decision:args.approval,
          guardrails:{approved:args.approval}},
          verification:{kind:"automated-check",role:"workflow-check",status:"passed",
            evidence:{summary:"checked",outputHash:"a".repeat(64),durationMs:0,truncated:false}}};
      }
    `;

    async function assembleChecker(
      content: string,
      configure?: (value: WorkflowProtocol) => void,
    ) {
      const value = certificationPackage(content);
      configure?.(value);
      const generated = await generatePackage({
        destination: path.join(root, "assembled"),
        projectRoot: root,
        implementationFiles: [{ path: "implementation/approve.mjs", content }],
        plan: {
          schemaVersion: 1,
          goal: value.goal,
          skillCreatorIntent: "new-skill",
          skillSources: [],
          workflow: value as unknown as WorkflowInput,
          defaultLocale: "en",
        },
        proposal: {
          schemaVersion: 1,
          name: value.name,
          goal: value.goal,
          intent: "new-skill",
          planHash: hash,
          workflow: value,
          candidates: [],
          blockers: [],
          warnings: [],
          canInitialize: true,
        },
      });
      const state: CreatorState = {
        name: value.name,
        status: "generated",
        schemaVersion: 1,
        projectRoot: root,
        planPath: "plan",
        planHash: hash,
        draftPath: root,
        currentHash: null,
        candidates: [],
        generated: {
          packageRoot: generated.packageRoot,
          protocolPath: path.join(
            generated.packageRoot,
            "reference",
            "workflow-protocol.json",
          ),
          evalPath: path.join(generated.packageRoot, "badger", "eval.yaml"),
        },
      };
      return { value, state, packageRoot: generated.packageRoot };
    }

    it("shares the checker deadline across outcomes even when progress consumes it", async () => {
      const { withCertificationContext, checkerTimeRemaining } =
        await import("../src/eval/sandbox.js");
      const { value, packageRoot } = await assembleChecker(approvalModule);
      const generatedPackageHash = await hashDirectory(packageRoot);
      const remaining: number[] = [];
      const result = await withCertificationContext(
        {
          tempDirectory: path.join(root, "checker-window"),
          timeLimitMilliseconds: 5000,
          childTimeLimitMilliseconds: 500,
          checkerTimeLimitMilliseconds: 250,
          checkerBudgetMilliseconds: 60,
          memoryLimitBytes: 512 * 1024 * 1024,
          outputLimitBytes: 4 * 1024 * 1024,
        },
        async () => {
          remaining.push(checkerTimeRemaining());
          if (remaining.length === 1)
            await new Promise((resolve) => setTimeout(resolve, 100));
        },
        () =>
          certifyWorkflowExecution({
            protocol: value,
            packageRoot,
            generatedPackageHash,
          }),
      );
      expect(remaining).toHaveLength(2);
      expect(remaining[1]).toBeLessThanOrEqual(0);
      expect(result.evidence.status).toBe("failed");
      expect(result.evidence.observations).toEqual([]);
      expect(result.blockers).toEqual(
        ["accept", "skip"].map((outcome) =>
          expect.stringContaining(
            `outcome ${outcome} failed workflow execution: Evaluation exceeded its total time limit`,
          ),
        ),
      );
    });

    it("observes each committed checker outcome before a human Decision without exposing its evidence at the gate", async () => {
      const { value, packageRoot } = await assembleChecker(
        approvalModule,
        (workflow) => {
          workflow.capabilities!.features.push("decision-nodes");
          const finish = workflow.nodes[1];
          finish.kind = "decision";
          finish.decision = {
            id: "review",
            question: "Accept this result?",
            choices: [{ id: "accept", label: "Accept", to: null }],
          };
        },
      );
      const result = await certifyWorkflowExecution({
        protocol: value,
        packageRoot,
        generatedPackageHash: await hashDirectory(packageRoot),
      });
      expect(result.blockers).toEqual([]);
      expect(
        result.evidence.observations.map((item) => item.outcomeId),
      ).toEqual(["accept", "skip"]);
    }, 15000);

    it("requires actual package execution and current receipts for both outcomes", async () => {
      const { state } = await assembleChecker(approvalModule);
      const report = await evaluatePackage(state, { persistState: false });
      expect(report.checks.filter((check) => !check.passed)).toEqual([]);
      const execution = report.runtime!.workflowExecution!;
      expect(execution.status).toBe("certified");
      expect(
        execution.observations.map((item) => [
          item.outcomeId,
          item.effects,
          item.artifacts.length,
        ]),
      ).toEqual([
        ["accept", 1, 5],
        ["skip", 1, 1],
      ]);
      expect(reviewState(state).runtime.blockers).toEqual([]);
      state.eval!.runtime!.workflowExecution!.observations.pop();
      expect(reviewState(state).runtime.blockers).toContain(
        "Workflow execution evidence is incomplete for the declared checker outcomes",
      );
      delete state.eval!.runtime!.workflowExecution;
      expect(reviewState(state).runtime.blockers).toContain(
        "Missing or stale workflow execution evidence for the current package",
      );
    }, 180000);

    it("fails evaluation when a declared producer omits its proof on just one outcome", async () => {
      const { state } = await assembleChecker(
        approvalModule.replace(
          "guardrails:{approved:args.approval}",
          'guardrails:choice === "skip" ? {} : {approved:args.approval}',
        ),
      );
      const report = await evaluatePackage(state, { persistState: false });
      expect(report.passed).toBe(false);
      expect(report.runtime?.workflowExecution).toMatchObject({
        status: "failed",
        untestedOutcomes: [{ nodeId: "check", outcomeId: "skip" }],
        observations: [{ outcomeId: "accept" }],
      });
      expect(
        report.checks.find(
          (item) => item.id === "workflow-runtime-certification",
        )?.passed,
      ).toBe(true);
      expect(
        report.checks.find((item) => item.id === "workflow-execution"),
      ).toMatchObject({
        passed: false,
        detail: expect.stringContaining("guardrail:check.approved"),
      });
      expect(reviewState(state).runtime.state).toBe("blocked");
    }, 180000);

    it("refuses a checker that ignores the retained result on retry", async () => {
      const { value, packageRoot } = await assembleChecker(
        approvalModule.replace(
          "const choice = authorize(args);",
          `
          const choice = authorize(args);
          args.receipt = { choice, attempt: args.run.attemptId,
            files:choice === "accept" ? ["settings","result","view","draft","review"] : ["settings"] };
        `,
        ),
      );
      const result = await certifyWorkflowExecution({
        protocol: value,
        packageRoot,
        generatedPackageHash: await hashDirectory(packageRoot),
      });
      expect(result.evidence.status).toBe("failed");
      expect(result.blockers.join(" ")).toContain("native receipt");
      expect(result.evidence.untestedOutcomes).toHaveLength(2);
    }, 15000);

    it("rejects outcome declarations missing required scope inputs or producers", () => {
      const value = certificationPackage(approvalModule);
      const requirement = value.nodes[0].guardrails[0].verification!;
      requirement.scope!.artifacts!.push({
        id: "check-output.result",
        required: true,
      });
      requirement.scope!.evidence = [
        { id: "check-output.decision", required: true },
      ];
      expect(checkerEvidenceProblems(value)).toEqual(
        expect.arrayContaining([
          expect.stringMatching(/check.*skip.*check-output.result/),
          expect.stringMatching(/check.*accept.*check-output.decision/),
        ]),
      );
    });

    it("detects native results overwritten by parameters or host roots", () => {
      const value = certificationPackage(approvalModule);
      const checker = value.nodes[0].guardrails[0].verification!.localChecker!;
      checker.parameters = { receipt: "fixed" };
      expect(checkerEvidenceProblems(value)).toContainEqual(
        expect.stringMatching(
          /check.*accept.*cannot receive native result receipt/,
        ),
      );
      checker.resultArgument = "outputs";
      expect(checkerEvidenceProblems(value)).toContainEqual(
        expect.stringMatching(
          /check.*skip.*cannot receive native result outputs/,
        ),
      );
    });

    it("rejects stale report labels and truncated transition histories", async () => {
      const { value, packageRoot } = await assembleChecker(
        approvalModule,
        (protocol) => {
          const first = structuredClone(protocol.nodes[1]);
          first.id = "prepare";
          first.label = "Prepare";
          first.implementation.skill = "prepare-skill";
          protocol.nodes.unshift(first);
          protocol.edges.unshift({
            from: "prepare",
            to: "check",
            condition: "success",
          });
          protocol.evals[0].expectedNodeOrder.unshift("prepare");
        },
      );
      const generatedPackageHash = await hashDirectory(packageRoot);
      const result = await certifyWorkflowExecution({
        protocol: value,
        packageRoot,
        generatedPackageHash,
      });
      expect(result.blockers).toEqual([]);
      const execution = structuredClone(result.evidence);
      for (const item of execution.observations) item.transitions.shift();
      execution.untestedNodes = ["prepare", "finish"];
      expect(
        workflowExecutionBlockers(value, generatedPackageHash, execution),
      ).not.toEqual([]);
      const relabelled = {
        ...result.evidence,
        generatedPackageHash: "b".repeat(64),
      };
      expect(
        workflowExecutionBlockers(
          value,
          relabelled.generatedPackageHash,
          relabelled,
        ),
      ).not.toEqual([]);
    }, 20000);

    it("checks a conditional terminal outcome separately from a continuation", async () => {
      const content = approvalModule.replace(
        "return {artifacts,",
        "return {artifacts, routing:{choice},",
      );
      const { packageRoot, value } = await assembleChecker(
        content,
        (protocol) => {
          const outcomes =
            protocol.nodes[0].guardrails[0].verification!.localChecker!
              .outcomes!;
          outcomes[1].next = null;
          for (const outcome of outcomes)
            outcome.routing = { choice: outcome.id };
          protocol.edges = [
            ...protocol.edges.filter(
              (edge) => edge.from !== "check" || edge.condition !== "success",
            ),
            ...outcomes.map((outcome) => ({
              from: "check",
              to: outcome.next,
              condition: "success" as const,
              when: { field: "choice", equals: outcome.id },
            })),
          ];
          protocol.routing = {
            transitions: protocol.edges,
            fields: { choice: ["accept", "skip"] },
          };
        },
      );
      const certification = await certifyWorkflowExecution({
        protocol: value,
        packageRoot,
        generatedPackageHash: await hashDirectory(packageRoot),
      });
      expect(certification.blockers).toEqual([]);
      expect(
        certification.evidence.observations.map(
          (item) => item.transitions.at(-1)?.to,
        ),
      ).toEqual(["finish", null]);
      value.nodes[0].guardrails[0].verification!.localChecker!.outcomes!.pop();
      expect(checkerEvidenceProblems(value)).toContainEqual(
        expect.stringMatching(/check.*no outcome.*skip.*terminal/),
      );
    }, 15000);

    it("keeps legacy checker protocols readable and identifies unproducible outputs before rebuilding", async () => {
      const value = certificationPackage(approvalModule);
      const checker = value.nodes[0].guardrails[0].verification!.localChecker!;
      const outcomes = checker.outcomes!;
      delete checker.outcomes;
      await fs.mkdir(path.join(root, "outputs"));
      const started = await createWorkflowRuntime().start({
        protocol: value,
        runRoot,
        runId: "pinned",
        externalRoots: { outputs: root + "/outputs" },
      });
      expect(started.currentNode).toBe("check");
      expect(checkerEvidenceProblems(value)).toContainEqual(
        expect.stringMatching(/check.*undeclared.*guardrail:check.approved/),
      );
      checker.outcomes = outcomes;
      outcomes[1].evidence.pop();
      outcomes[1].artifacts = [];
      expect(checkerEvidenceProblems(value)).toEqual([
        expect.stringMatching(/skip.*check-output.decision/),
        expect.stringMatching(/skip.*check-output.settings/),
      ]);
    });

    it.each(["beforeNative", "dispatch"])(
      "runs the packaged %s handler on checked bytes before native effects",
      async (mode) => {
        const value = protocol();
        value.nodes[0].guardrails.push({
          id: "review-scope",
          label: "Review scope",
          validation: "semantic",
        });
        const content = [
          'export function authorize({ allowed }) { if (!allowed) throw new Error("unapproved"); return "work"; }',
          'export async function guarded(args) { authorize(args); return args.executeNative("work"); }',
          'export function sample() { return {input: {allowed:true}, staleInput: {allowed:false}, executeNative: () => "recorded", resume: record => ({allowed:true, record})}; }',
          'export function verify({allowed,omit,record}) { if (!allowed || record !== "recorded") throw new Error("unapproved"); return {evidence:omit ? {completedChecks:["review-scope"]} : {guardrails:{"review-scope":{allowed}}},verification:{kind:"automated-check",role:"workflow-check",status:"passed",evidence:{summary:"checked",outputHash:"a".repeat(64),durationMs:0,truncated:false}}}; }',
        ].join("\n");
        const source = {
          path: "implementation/check.mjs",
          sha256: createHash("sha256").update(content).digest("hex"),
          verify: "verify",
          outcomes: [
            {
              id: "accepted",
              evidence: ["guardrail:check.review-scope"],
              artifacts: [],
              next: "finish",
              fixture: "sample",
            },
          ],
        };
        value.nodes[0].guardrails[0].verification!.localChecker =
          mode === "dispatch"
            ? { ...source, dispatch: "guarded" }
            : {
                ...source,
                beforeNative: "authorize",
                resultArgument: "record",
              };
        const options = {
          destination: path.join(root, "package-" + mode),
          projectRoot: root,
          plan: {
            schemaVersion: 1,
            goal: value.goal,
            skillCreatorIntent: "new-skill",
            skillSources: [],
            workflow: value as unknown as WorkflowInput,
            defaultLocale: "en",
          } satisfies FactoryPlan,
          proposal: {
            schemaVersion: 1,
            name: value.name,
            goal: value.goal,
            intent: "new-skill",
            planHash: hash,
            proposalHash: hash + "-proposal",
            workflow: value,
            candidates: [],
            blockers: [],
            warnings: [],
            canInitialize: true,
          } satisfies FactoryProposal,
        };
        await expect(
          generatePackage({
            ...options,
            implementationFiles: [{ path: source.path, content: "changed" }],
          }),
        ).rejects.toThrow(/differs from approved/);
        const generated = await generatePackage({
          ...options,
          implementationFiles: [{ path: source.path, content }],
        });
        const incomplete = structuredClone(options);
        const certification = await certifyWorkflowExecution({
          protocol: value,
          packageRoot: generated.packageRoot,
          generatedPackageHash: await hashDirectory(generated.packageRoot),
        });
        expect(certification.blockers).toEqual([]);
        expect(
          workflowExecutionBlockers(
            value,
            "b".repeat(64),
            certification.evidence,
          ),
        ).toContain(
          "Missing or stale workflow execution evidence for the current package",
        );
        expect(certification.evidence).toMatchObject({
          status: "certified",
          untestedNodes: ["finish"],
          untestedOutcomes: [],
          observations: [
            {
              effects: 1,
              recoveryChecked: true,
              transitions: [{ from: "check", to: "finish" }],
            },
          ],
        });
        incomplete.proposal.workflow.nodes[0].guardrails[0].verification!.localChecker!.outcomes![0].evidence =
          [];
        await expect(
          generatePackage({
            ...incomplete,
            destination: path.join(root, "incomplete"),
            implementationFiles: [{ path: source.path, content }],
          }),
        ).rejects.toThrow(/check.*accepted.*guardrail:check.review-scope/);
        const runtime = createWorkflowRuntime();
        const opened = await runtime.start({
          protocol: value,
          runRoot,
          runId: "portable",
        });
        const { runLocalChecker, submitLocalChecker } = await import(
          pathToFileURL(
            path.join(
              generated.packageRoot,
              "scripts/workflow-local-checker.mjs",
            ),
          ).href
        );
        let calls = 0;
        const host = {
          executeNative: () => {
            calls++;
            return "recorded";
          },
        };
        const args = {
          target: runRoot,
          requirementId: "verified",
          phase: "dispatch",
          host,
          input: { allowed: true, record: "recorded" },
        };
        await expect(
          runLocalChecker({ ...args, input: { allowed: false } }),
        ).rejects.toThrow(/unapproved/);
        expect(calls).toBe(0);
        await runLocalChecker(args);
        expect(calls).toBe(1);
        await expect(
          runLocalChecker({
            ...args,
            phase: "verify",
            input: { allowed: true, omit: true, record: "recorded" },
          }),
        ).rejects.toThrow(/accepted.*guardrail:check.review-scope/);
        const checked = await runLocalChecker({ ...args, phase: "verify" });
        const { validateWorkflowSubmission } = await import(
          pathToFileURL(
            path.join(generated.packageRoot, "scripts/workflow-runtime.mjs"),
          ).href
        );
        const changed = await validateWorkflowSubmission(runRoot, {
          ...checked,
          actionId: opened.pendingAction!.id,
          nodeId: "check",
          runId: opened.runId,
          revision: opened.revision,
          execution: opened.execution,
          status: "succeeded",
          summary: "Changed proof",
          evidence: { guardrails: { "review-scope": { allowed: false } } },
        });
        expect(changed.findings).toContainEqual(
          expect.objectContaining({ code: "verification-receipt-invalid" }),
        );
        await fs.writeFile(
          path.join(generated.packageRoot, source.path),
          content + "\n",
        );
        await expect(runLocalChecker(args)).rejects.toThrow(/bytes changed/);
        expect(calls).toBe(1);
        await fs.writeFile(
          path.join(generated.packageRoot, source.path),
          content,
        );
        const mismatched = await runtime.submit(runRoot, {
          actionId: opened.pendingAction!.id,
          nodeId: "check",
          runId: opened.runId,
          revision: opened.revision,
          execution: opened.execution,
          status: "succeeded",
          summary: "A caller copied the declared checker identity",
          verification: {
            kind: "automated-check",
            status: "passed",
            role: "workflow-check",
            provider: "package-local",
            verifierSubject: "sha256:" + source.sha256,
            evidence: {
              summary: "checked",
              outputHash: hash,
              durationMs: 0,
              truncated: false,
            },
          },
        });
        expect(mismatched.disposition).toBe("blocked");
        const next = await submitLocalChecker({
          ...args,
          summary: "Verified locally",
        });
        expect(next.blockers).toEqual([]);
        expect(next.currentNode).toBe("finish");
        expect(
          (await runtime.inspect(runRoot))?.verificationReceipts,
        ).toHaveLength(1);
      },
      15000,
    );
  });
});
