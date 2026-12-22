import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { buildProposal, readPlan } from "../src/factory/proposal.js";
import { generatePackage } from "../src/factory/generate.js";
import { initializeState, readState } from "../src/factory/state.js";
import { evaluatePackage } from "../src/eval/run.js";
import {
  assemblePackage as assemblePackageImplementation,
  initializeAuthoringSession,
  runManualAuthoringFixture,
} from "../src/authoring/index.js";
import { deriveAuthoringPlan } from "../src/authoring/plan.js";
import {
  approveReview,
  distributePreview as distributePreviewImplementation,
  publishState as publishStateImplementation,
  reviewState,
} from "../src/publish/lifecycle.js";
import type { FactoryPlan } from "../src/types.js";

const assemblePackage = (
  state: Parameters<typeof assemblePackageImplementation>[0],
) => assemblePackageImplementation(state, true);
const publishState = (
  state: Parameters<typeof publishStateImplementation>[0],
) => publishStateImplementation(state, true);
const distributePreview = (
  state: Parameters<typeof distributePreviewImplementation>[0],
  destination: Parameters<typeof distributePreviewImplementation>[1],
) => distributePreviewImplementation(state, destination, true);

describe("standalone Creator lifecycle", () => {
  let project: string;
  let skillRoot: string;
  let planPath: string;

  beforeEach(async () => {
    project = await fs.mkdtemp(path.join(os.tmpdir(), "badger-lifecycle-"));
    skillRoot = path.join(project, ".agents", "skills", "primer-design");
    await fs.mkdir(skillRoot, { recursive: true });
    await fs.writeFile(
      path.join(skillRoot, "SKILL.md"),
      "---\nname: primer-design\ndescription: Primer design.\n---\n\n# Primer Design\n",
    );
    const plan: FactoryPlan = {
      schemaVersion: 1,
      goal: "Create a primer workflow.",
      skillCreatorIntent: "new-skill",
      skillSources: [{ name: "primer-design", location: skillRoot }],
      defaultLocale: "en",
      workflow: {
        kind: "workflow-kernel",
        name: "primer-workflow",
        goal: "Create primers.",
        customNodes: [
          {
            id: "design",
            label: "Design",
            kind: "action",
            responsibility: "Design candidate primers.",
            implementation: {
              skill: "primer-design",
              operation: "default",
              scope: "main",
            },
            operations: ["require", "augment", "disable"],
            outputSchemas: ["design.v1"],
            guardrails: [],
          },
        ],
        outputSchemas: [
          {
            id: "design.v1",
            description: "Design output.",
            artifacts: [
              {
                id: "result",
                kind: "file",
                required: true,
                paths: ["design.txt"],
                validations: ["artifact-exists"],
              },
            ],
            evidence: [{ id: "summary", required: true }],
          },
        ],
      },
    };
    planPath = path.join(project, "plan.json");
    await fs.writeFile(planPath, JSON.stringify(plan, null, 2));
  });

  afterEach(async () => fs.rm(project, { recursive: true, force: true }));

  it("requires confirmation, then binds eval/review/publish to one hash", async () => {
    const plan = await readPlan(planPath);
    plan.workflow.customNodes.push({
      ...plan.workflow.customNodes[0],
      id: "check",
      label: "Check",
      responsibility: "Check the design output.",
      outputSchemas: [],
    });
    await fs.writeFile(planPath, JSON.stringify(plan));
    const proposal = await buildProposal({ projectRoot: project, planPath });
    expect(proposal.canInitialize).toBe(true);
    await expect(
      initializeState({
        projectRoot: project,
        planPath,
        proposalHash: proposal.proposalHash,
        confirmed: false,
      }),
    ).rejects.toThrow("confirmation");
    const initial = await initializeState({
      projectRoot: project,
      planPath,
      proposalHash: proposal.proposalHash,
      confirmed: true,
    });
    const generated = await generatePackage({
      proposal,
      plan,
      destination: initial.draftPath,
      projectRoot: initial.projectRoot,
    });
    initial.generated = generated;
    await initializeAuthoringSession({
      state: initial,
      plan: deriveAuthoringPlan({ proposal }),
      generated,
    });
    Object.assign(
      initial,
      await assemblePackage(
        await runManualAuthoringFixture({ state: initial }),
      ),
    );
    const report = await evaluatePackage(initial);
    expect(report.passed).toBe(true);
    expect(report.runtime).toMatchObject({
      authority: "WorkflowRuntime",
      generatedPackageHash: report.hash,
      identity: {
        protocolHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        packageHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        snapshotHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        nodeToStep: { design: "node-1-design", check: "node-2-check" },
      },
      declaredNodeOrder: ["design", "check"],
      compiledNodeOrder: ["design", "check"],
      observedNodeOrder: ["design", "check"],
      runId: expect.stringMatching(/^certification-[a-f0-9]{16}$/u),
      reverseRunId: expect.stringMatching(
        /^certification-[a-f0-9]{16}-reverse$/u,
      ),
      recoveryCount: 4,
      recovered: true,
      completed: true,
      identityConsistent: true,
      guardVerified: true,
      handoffConsistent: true,
      entryAdapterStarted: true,
      compatibilityAdapterResumed: true,
      freshProcessRecovered: true,
      publicRuntimeCompleted: true,
      reverseAdapterCompleted: true,
    });
    expect(report.runtime?.phase3).toMatchObject({
      status: "certified",
      generatedPackageHash: report.hash,
      evaluatedPackageHash: report.hash,
      fixturePackageHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      identity: {
        capabilityVersion: 3,
        resolverHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      },
    });
    expect((await readState(project, initial.name)).eval?.runtime).toEqual(
      report.runtime,
    );
    const stored = await readState(project, initial.name);
    const storedIdentity = stored.eval!.runtime!.identity;
    storedIdentity.nodeToStep = {
      check: "node-2-check",
      design: "node-1-design",
    };
    expect(reviewState(stored).state).toBe("reviewable");
    storedIdentity.nodeToStep = {
      design: "node-2-check",
      check: "node-1-design",
    };
    expect(reviewState(stored).runtime.blockers).toContain(
      "WorkflowRuntime Node-to-step identity is invalid",
    );
    const evaluationPath = initial.eval!.resultPath;
    const evaluationDocument = await fs.readFile(evaluationPath, "utf8");
    const tamperedEvaluation = JSON.parse(evaluationDocument) as {
      runtime: NonNullable<typeof report.runtime>;
    };
    tamperedEvaluation.runtime.completed = false;
    await fs.writeFile(
      evaluationPath,
      JSON.stringify(tamperedEvaluation, null, 2) + "\n",
    );
    expect(reviewState(initial).blockers).toContain(
      "WorkflowRuntime certification evidence does not match evaluation",
    );
    await fs.writeFile(evaluationPath, evaluationDocument);
    const invalidChecks = JSON.parse(evaluationDocument) as {
      checks: unknown[];
    };
    invalidChecks.checks = [];
    await fs.writeFile(
      evaluationPath,
      JSON.stringify(invalidChecks, null, 2) + "\n",
    );
    expect(reviewState(initial).blockers).toContain(
      "Evaluation evidence checks are invalid",
    );
    await fs.writeFile(evaluationPath, evaluationDocument);
    const conflictingSourceState = structuredClone(initial);
    const firstCandidate =
      conflictingSourceState.confirmedProposal!.candidates[0]!;
    const firstSource = firstCandidate.sources[0]!;
    firstCandidate.sources.push({ ...firstSource, hash: "0".repeat(64) });
    expect(reviewState(conflictingSourceState).blockers).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Source evidence hashes conflict/iu),
      ]),
    );
    const missingRevisionedEvidence = structuredClone(
      await readState(project, initial.name),
    );
    delete missingRevisionedEvidence.eval!.runtime!.phase3;
    expect(reviewState(missingRevisionedEvidence).blockers).toContain(
      "WorkflowRuntime revisioned workflow certification evidence is missing",
    );
    const malformedRevisionedEvidence = structuredClone(
      await readState(project, initial.name),
    );
    malformedRevisionedEvidence.eval!.runtime!.phase3 = {} as NonNullable<
      typeof malformedRevisionedEvidence.eval.runtime.phase3
    >;
    expect(reviewState(malformedRevisionedEvidence).blockers).toContain(
      "WorkflowRuntime revisioned workflow certification evidence is invalid",
    );
    const staleRevisionedEvidence = structuredClone(
      await readState(project, initial.name),
    );
    staleRevisionedEvidence.eval!.runtime!.phase3!.generatedPackageHash =
      "0".repeat(64);
    expect(reviewState(staleRevisionedEvidence).blockers).toContain(
      "WorkflowRuntime revisioned workflow evidence is stale for the generated package",
    );
    const stale = structuredClone(await readState(project, initial.name));
    stale.eval!.runtime!.identity.packageHash = "0".repeat(64);
    expect(reviewState(stale).blockers).toContain(
      "WorkflowRuntime package and snapshot identities differ",
    );
    expect(reviewState(await readState(project, initial.name)).state).toBe(
      "reviewable",
    );
    const transientApproval = await approveReview({
      state: await readState(project, initial.name),
      reviewer: "service-reviewer",
      approve: true,
      persistState: false,
    });
    expect(reviewState(transientApproval).state).toBe("publishable");
    expect((await readState(project, initial.name)).review).toBeUndefined();
    const transientPublished = await publishStateImplementation(
      transientApproval,
      true,
      {
        persistState: false,
        destination: path.join(project, ".badger", "service-publication"),
      },
    );
    expect(transientPublished.published!.path).toBe(
      path.join(project, ".badger", "service-publication"),
    );
    expect((await readState(project, initial.name)).published).toBeUndefined();
    await expect(
      publishStateImplementation(transientApproval, true, {
        persistState: false,
        destination: transientPublished.published!.path,
      }),
    ).rejects.toThrow();
    const approved = await approveReview({
      state: await readState(project, initial.name),
      reviewer: "test-reviewer",
      approve: true,
    });
    expect(reviewState(approved).state).toBe("publishable");
    expect(approved.review).toMatchObject({
      reviewer: "test-reviewer",
      hash: report.hash,
      readiness: {
        packageHash: report.hash,
        evaluationHash: report.hash,
        evaluationReportHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
        readinessHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      },
      readinessHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      approvalHash: expect.stringMatching(/^[a-f0-9]{64}$/u),
    });
    const changedEvaluation = JSON.parse(evaluationDocument) as {
      checks: Array<{ detail: string }>;
    };
    changedEvaluation.checks[0]!.detail = "Changed evaluation evidence.";
    await fs.writeFile(
      evaluationPath,
      JSON.stringify(changedEvaluation, null, 2) + "\n",
    );
    expect(reviewState(approved).blockers).toContain(
      "Publication approval evidence is stale for current readiness",
    );
    await fs.writeFile(evaluationPath, evaluationDocument);
    const changedCertification = JSON.parse(evaluationDocument) as {
      runtime: NonNullable<typeof report.runtime>;
    };
    changedCertification.runtime.completed = false;
    await fs.writeFile(
      evaluationPath,
      JSON.stringify(changedCertification, null, 2) + "\n",
    );
    expect(reviewState(approved).blockers).toContain(
      "WorkflowRuntime certification evidence does not match evaluation",
    );
    await fs.writeFile(evaluationPath, evaluationDocument);
    const tamperedApproval = structuredClone(approved);
    tamperedApproval.review!.reviewer = "intruder";
    expect(reviewState(tamperedApproval).blockers).toContain(
      "Publication approval integrity evidence is invalid",
    );
    const staleApproval = structuredClone(approved);
    staleApproval.review!.readinessHash = "0".repeat(64);
    const reapproved = await approveReview({
      state: staleApproval,
      reviewer: "replacement-reviewer",
      approve: true,
    });
    expect(reapproved.review?.reviewer).toBe("replacement-reviewer");
    const published = await publishState(reapproved);
    expect(published.status).toBe("published");
    expect(published.published?.hash).toBe(report.hash);
    const preview = await distributePreview(
      published,
      path.join(project, "install-preview"),
    );
    expect(preview.preview).toBe(true);
    expect(preview.files).toContain(
      path.join(project, "install-preview", "SKILL.md"),
    );
    await expect(
      fs.stat(path.join(project, "install-preview")),
    ).rejects.toMatchObject({
      code: "ENOENT",
    });

    const sourceSkillPath = path.join(skillRoot, "SKILL.md");
    const sourceSkillContent = await fs.readFile(sourceSkillPath, "utf8");
    await fs.appendFile(sourceSkillPath, "\nChanged source evidence.\n");
    expect(reviewState(published).blockers).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Source evidence is stale/iu),
      ]),
    );
    await expect(
      distributePreview(published, path.join(project, "source-preview")),
    ).rejects.toThrow(/source evidence/iu);
    await fs.writeFile(sourceSkillPath, sourceSkillContent);

    const reviewRecordPath = path.join(
      published.authoring!.recordsPath,
      "skill-review.json",
    );
    const reviewRecordDocument = await fs.readFile(reviewRecordPath, "utf8");
    const reviewRecord = JSON.parse(reviewRecordDocument) as {
      summary?: string;
    };
    reviewRecord.summary = `${reviewRecord.summary ?? ""}\nChanged authored evidence.`;
    await fs.writeFile(
      reviewRecordPath,
      JSON.stringify(reviewRecord, null, 2) + "\n",
    );
    await expect(
      distributePreview(published, path.join(project, "authored-preview")),
    ).rejects.toThrow(/authoring|stale/iu);
    await fs.writeFile(reviewRecordPath, reviewRecordDocument);

    await fs.appendFile(
      path.join(published.generated!.packageRoot, "SKILL.md"),
      "\nChanged after approval.\n",
    );
    expect(reviewState(published).state).toBe("blocked");
    await expect(
      distributePreview(published, path.join(project, "changed-preview")),
    ).rejects.toThrow(/current package hash/iu);
  }, 15_000);

  it("resolves shared Skill roots and isolates generated artifacts", async () => {
    const sharedRoot = path.join(project, "shared-skills");
    const sharedSkill = path.join(sharedRoot, "genome-download");
    await fs.mkdir(sharedSkill, { recursive: true });
    await fs.writeFile(
      path.join(sharedSkill, "SKILL.md"),
      "---\nname: genome-download\ndescription: Genome download.\n---\n",
    );
    const plan = await readPlan(planPath);
    plan.skillSources = [{ name: "genome-download", location: sharedSkill }];
    plan.artifactRoot = "generated";
    plan.workflow.customNodes[0].implementation.skill = "genome-download";
    await fs.writeFile(planPath, JSON.stringify(plan, null, 2));

    const proposal = await buildProposal({ projectRoot: project, planPath });
    expect(proposal.canInitialize).toBe(true);
    expect(proposal.candidates[0].sources[0].root).toBe(sharedSkill);
    const state = await initializeState({
      projectRoot: project,
      planPath,
      proposalHash: proposal.proposalHash,
      confirmed: true,
    });
    expect(state.draftPath).toBe(
      path.join(project, "generated", "primer-workflow"),
    );
  });
});
