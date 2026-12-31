import { afterEach, describe, expect, it } from "vitest";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import type { AuthoringLaneId } from "../src/authoring/types.js";
import { readAuthoringPlan } from "../src/authoring/index.js";
import { manualAuthoringLaneOutput } from "../src/authoring/manual-fixture.js";
import { readState } from "../src/factory/state.js";

const execFileAsync = promisify(execFile);

interface CliFailure {
  code: number;
  stdout: string;
  stderr: string;
}

async function run(
  args: string[],
): Promise<{ stdout: string; stderr: string }> {
  return execFileAsync(process.execPath, ["bin/badger.js", ...args], {
    cwd: path.resolve(process.cwd()),
  });
}

async function json<T = Record<string, any>>(args: string[]): Promise<T> {
  const { stdout } = await run(args);
  return JSON.parse(stdout) as T;
}

async function fail(args: string[]): Promise<CliFailure> {
  return execFileAsync(process.execPath, ["bin/badger.js", ...args], {
    cwd: path.resolve(process.cwd()),
  }).then(
    ({ stdout }) => {
      throw new Error(`Expected badger ${args.join(" ")} to fail:\n${stdout}`);
    },
    (error: CliFailure) => error,
  );
}

function sha256(value: string | Buffer): string {
  return createHash("sha256").update(value).digest("hex");
}

async function snapshotTree(root: string): Promise<Record<string, string>> {
  const result: Record<string, string> = {};
  async function visit(directory: string, relative = ""): Promise<void> {
    const entries = await fs.readdir(directory, { withFileTypes: true });
    entries.sort((left, right) => left.name.localeCompare(right.name));
    for (const entry of entries) {
      const nextRelative = relative ? `${relative}/${entry.name}` : entry.name;
      const absolute = path.join(directory, entry.name);
      if (entry.isDirectory()) {
        result[`${nextRelative}/`] = "dir";
        await visit(absolute, nextRelative);
      } else if (entry.isFile()) {
        result[nextRelative] = sha256(await fs.readFile(absolute));
      }
    }
  }
  await visit(root);
  return result;
}

const LANES: AuthoringLaneId[] = [
  "script",
  "reference",
  "pause-points",
  "workflow-entry",
  "skill-core",
  "skill-review",
];

function planFixture(options: {
  goal: string;
  workflowName: string;
  skillName: string;
  skillLocation: string;
}) {
  return {
    schemaVersion: 1,
    goal: options.goal,
    skillCreatorIntent: "new-skill",
    skillSources: [
      { name: options.skillName, location: options.skillLocation },
    ],
    defaultLocale: "en",
    workflow: {
      kind: "workflow-kernel",
      name: options.workflowName,
      goal: options.goal,
      customNodes: [
        {
          id: "design",
          label: "Design",
          kind: "action",
          responsibility: "Design candidate primers.",
          implementation: {
            skill: options.skillName,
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
          artifacts: [],
          evidence: [{ id: "summary", required: true }],
        },
      ],
    },
  };
}

describe("badger create quickstart", () => {
  const temporary: string[] = [];

  afterEach(async () => {
    for (const directory of temporary.splice(0))
      await fs.rm(directory, { recursive: true, force: true });
  });

  async function makeTemp(prefix: string): Promise<string> {
    const directory = await fs.mkdtemp(path.join(os.tmpdir(), prefix));
    temporary.push(directory);
    return directory;
  }

  it("drives start through publish and passes badger eval and badger review", async () => {
    const temp = await makeTemp("badger-cli-create-");
    const project = path.join(temp, "project");
    await fs.mkdir(project);
    const sourcesRoot = path.join(temp, "sources");
    const skillRoot = path.join(sourcesRoot, "primer-design");
    await fs.mkdir(skillRoot, { recursive: true });
    await fs.writeFile(
      path.join(skillRoot, "SKILL.md"),
      "---\nname: primer-design\ndescription: Primer design.\n---\n\n# Primer Design\n\nDesign primers.\n",
    );
    const sop = path.join(temp, "primer-sop.md");
    const sopContent =
      "# Primer Design SOP\n\nRead the template and design candidate primers.\n";
    await fs.writeFile(sop, sopContent);

    const startArgs = [
      "create",
      "start",
      "--project",
      project,
      "--document",
      sop,
      "--skill",
      `primer-design=${skillRoot}`,
      "--source-root",
      sourcesRoot,
      "--name",
      "primer-workflow",
      "--locale",
      "en",
      "--json",
    ];
    const started = await json(startArgs);
    expect(started.phase).toBe("started");
    expect(started.name).toBe("primer-workflow");
    expect(started.promptPath).toBe(".badger/create/prompts/01-plan.md");
    expect(started.outputPath).toBe(".badger/create/plan.json");
    const copiedSop = await fs.readFile(
      path.join(project, "sources/documents/1-primer-sop.md"),
      "utf8",
    );
    expect(copiedSop).toBe(sopContent);

    const createStatePath = path.join(project, ".badger/create/state.json");
    let createState = JSON.parse(
      await fs.readFile(createStatePath, "utf8"),
    ) as any;
    expect(createState.schemaVersion).toBe(1);
    expect(createState.phase).toBe("started");
    expect(createState.name).toBe("primer-workflow");
    expect(createState.locale).toBe("en");
    expect(createState.documents[0]).toMatchObject({
      path: "sources/documents/1-primer-sop.md",
      hash: sha256(sopContent),
    });
    expect(createState.skills[0].hash).toMatch(/^[a-f0-9]{64}$/u);

    const planPrompt = await fs.readFile(
      path.join(project, ".badger/create/prompts/01-plan.md"),
      "utf8",
    );
    expect(planPrompt).toContain("primer-workflow");
    expect(planPrompt).toContain("FactoryPlan");
    expect(planPrompt).toContain(
      `badger create status --project ${project} --json`,
    );
    expect(planPrompt).toContain(".badger/create/plan.json");
    expect(
      await fs.access(path.join(project, ".badger/create/prompts/02-init.md")),
    ).toBeUndefined();

    const startedNext = await json([
      "create",
      "next",
      "--project",
      project,
      "--json",
    ]);
    expect(startedNext).toEqual({
      phase: "started",
      action: "plan",
      promptPath: ".badger/create/prompts/01-plan.md",
      outputPath: ".badger/create/plan.json",
      blockers: [],
      commands: { preview: null, confirm: null },
    });
    const startedStatus = await json([
      "create",
      "status",
      "--project",
      project,
      "--json",
    ]);
    expect(startedStatus.phase).toBe("started");
    expect(startedStatus.promptPath).toBe(".badger/create/prompts/01-plan.md");
    expect(startedStatus.outputPath).toBe(".badger/create/plan.json");
    expect(startedStatus.blockers).toEqual([]);
    expect(startedStatus.hashes).toEqual({});
    expect(startedStatus.confirmations).toEqual([]);

    const planFile = path.join(project, ".badger/create/plan.json");
    const plan = planFixture({
      goal: "Design a primer workflow.",
      workflowName: "primer-workflow",
      skillName: "primer-design",
      skillLocation: skillRoot,
    });
    await fs.writeFile(planFile, JSON.stringify(plan, null, 2));

    const plannedNext = await json([
      "create",
      "next",
      "--project",
      project,
      "--json",
    ]);
    expect(plannedNext).toEqual({
      phase: "planned",
      action: "initialize",
      promptPath: ".badger/create/prompts/02-init.md",
      outputPath: null,
      blockers: [],
      commands: {
        preview: `badger create plan --project ${project} --file .badger/create/plan.json`,
        confirm: `badger create plan --project ${project} --file .badger/create/plan.json --proposal <hash> --confirm`,
      },
    });

    // Preview alone changes no file.
    const beforePreview = await snapshotTree(project);
    const preview = await json([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--json",
    ]);
    expect(await snapshotTree(project)).toEqual(beforePreview);
    expect(preview.phase).toBe("planned");
    expect(preview.planHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(preview.proposalHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(preview.canInitialize).toBe(true);
    expect(preview.workflow.kind).toBe("workflow-kernel");
    expect(preview.workflow.name).toBe("primer-workflow");
    expect(preview.sources).toHaveLength(1);
    expect(preview.sources[0].status).toBe("available");
    expect(preview.sources[0].sources[0].hash).toMatch(/^[a-f0-9]{64}$/u);
    expect(preview.diagnostics).toEqual({ blockers: [], warnings: [] });
    expect(preview.blockers).toEqual([]);

    const missingProposal = await fail([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--confirm",
      "--json",
    ]);
    expect(missingProposal.code).toBe(1);
    expect(missingProposal.stderr).toMatch(/--proposal|proposalHash/iu);
    await expect(
      fs.access(path.join(project, ".badger/states/primer-workflow.json")),
    ).rejects.toThrow();

    const wrongProposal = await fail([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--proposal",
      "0".repeat(64),
      "--confirm",
      "--json",
    ]);
    expect(wrongProposal.code).toBe(1);
    expect(wrongProposal.stderr).toMatch(/does not match/iu);

    const initialized = await json([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--proposal",
      preview.proposalHash,
      "--confirm",
      "--json",
    ]);
    expect(initialized.phase).toBe("initialized");
    expect(initialized.proposalHash).toBe(preview.proposalHash);
    expect(initialized.creatorStateHash).toMatch(/^[a-f0-9]{64}$/u);
    await fs.access(path.join(project, ".badger/states/primer-workflow.json"));
    const repeatedInit = await json([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--proposal",
      preview.proposalHash,
      "--confirm",
      "--json",
    ]);
    expect(repeatedInit).toEqual(initialized);

    createState = JSON.parse(await fs.readFile(createStatePath, "utf8"));
    expect(createState.phase).toBe("initialized");
    expect(createState.hashes.planHash).toBe(preview.planHash);
    expect(createState.hashes.proposalHash).toBe(preview.proposalHash);
    expect(createState.hashes.creatorStateHash).toBe(
      initialized.creatorStateHash,
    );
    expect(createState.confirmations).toHaveLength(1);
    expect(createState.confirmations[0]).toMatchObject({
      phase: "planned",
      digest: preview.proposalHash,
    });
    const initializedStatus = await json([
      "create",
      "status",
      "--project",
      project,
      "--json",
    ]);
    expect(initializedStatus.phase).toBe("initialized");
    expect(initializedStatus.promptPath).toBe(
      ".badger/create/prompts/03-scaffold.md",
    );
    expect(initializedStatus.outputPath).toBeNull();
    expect(initializedStatus.blockers).toEqual([]);

    const beforeScaffoldPreview = await snapshotTree(project);
    const scaffoldPreview = await json([
      "create",
      "scaffold",
      "--project",
      project,
      "--json",
    ]);
    expect(await snapshotTree(project)).toEqual(beforeScaffoldPreview);
    expect(scaffoldPreview.digest).toMatch(/^[a-f0-9]{64}$/u);
    const scaffoldMissingDigest = await fail([
      "create",
      "scaffold",
      "--project",
      project,
      "--confirm",
      "--json",
    ]);
    expect(scaffoldMissingDigest.code).toBe(1);
    expect(scaffoldMissingDigest.stderr).toMatch(/preview digest/iu);
    const scaffoldWrongDigest = await fail([
      "create",
      "scaffold",
      "--project",
      project,
      "--digest",
      "0".repeat(64),
      "--confirm",
      "--json",
    ]);
    expect(scaffoldWrongDigest.code).toBe(1);
    expect(scaffoldWrongDigest.stderr).toMatch(/does not match/iu);
    expect(
      await fs.access(path.join(project, ".badger/drafts/primer-workflow")),
    ).toBeUndefined();

    const scaffoldArgs = [
      "create",
      "scaffold",
      "--project",
      project,
      "--digest",
      scaffoldPreview.digest,
      "--confirm",
      "--json",
    ];
    const scaffolded = await json(scaffoldArgs);
    expect(scaffolded.phase).toBe("scaffolded");
    expect(scaffolded.generatedPackageHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(scaffolded.authoringSessionRevision).toBeGreaterThanOrEqual(1);
    await fs.access(
      path.join(project, ".badger/drafts/primer-workflow/SKILL.md"),
    );
    expect(await json(scaffoldArgs)).toEqual(scaffolded);

    const authoring = await json([
      "create",
      "authoring",
      "--project",
      project,
      "--json",
    ]);
    expect(authoring.lanes.map((lane: any) => lane.id)).toEqual(LANES);
    for (const lane of authoring.lanes) {
      await fs.access(path.join(project, lane.promptPath));
      expect(lane.outputPath).toBe(`.badger/create/authoring/${lane.id}.json`);
    }
    const authoringNext = await json([
      "create",
      "next",
      "--project",
      project,
      "--json",
    ]);
    expect(authoringNext.phase).toBe("authoring");
    expect(authoringNext.action).toBe("record");
    expect(authoringNext.promptPath).toBe(
      ".badger/create/prompts/05-record-script.md",
    );
    expect(authoringNext.outputPath).toBe(
      ".badger/create/authoring/script.json",
    );
    expect(authoringNext.commands.preview).toContain("badger create record");
    expect(authoringNext.commands.confirm).toContain("--expected-revision <n>");

    await fs.mkdir(path.join(project, ".badger/create/authoring"), {
      recursive: true,
    });
    const recordedOutputs: Record<string, any> = {};
    for (const lane of LANES) {
      const kernelState = await readState(project, "primer-workflow");
      const authoringPlan = await readAuthoringPlan(kernelState);
      const laneOutput = manualAuthoringLaneOutput(
        kernelState,
        authoringPlan,
        lane,
      );
      const relativeOutput = `.badger/create/authoring/${lane}.json`;
      const absoluteOutput = path.join(project, relativeOutput);
      await fs.writeFile(
        absoluteOutput,
        JSON.stringify(laneOutput, null, 2) + "\n",
      );
      const fileHash = sha256(await fs.readFile(absoluteOutput));
      if (lane === "script") {
        const beforeRecordPreview = await snapshotTree(project);
        const previewRecord = await json([
          "create",
          "record",
          "--project",
          project,
          "--lane",
          lane,
          "--file",
          relativeOutput,
          "--json",
        ]);
        expect(await snapshotTree(project)).toEqual(beforeRecordPreview);
        expect(previewRecord.digest).toBe(fileHash);
        expect(previewRecord.expectedRevision).toBe(
          scaffolded.authoringSessionRevision,
        );
      }
      const previewRecord = await json([
        "create",
        "record",
        "--project",
        project,
        "--lane",
        lane,
        "--file",
        relativeOutput,
        "--json",
      ]);
      expect(previewRecord.digest).toBe(fileHash);
      const recordArgs = [
        "create",
        "record",
        "--project",
        project,
        "--lane",
        lane,
        "--file",
        relativeOutput,
        "--expected-revision",
        String(previewRecord.expectedRevision),
        "--digest",
        previewRecord.digest,
        "--confirm",
        "--json",
      ];
      if (lane === "script") {
        const recordWrong = await fail([
          "create",
          "record",
          "--project",
          project,
          "--lane",
          lane,
          "--file",
          relativeOutput,
          "--expected-revision",
          String(previewRecord.expectedRevision),
          "--digest",
          "0".repeat(64),
          "--confirm",
          "--json",
        ]);
        expect(recordWrong.code).toBe(1);
        expect(recordWrong.stderr).toMatch(/does not match/iu);
      }
      const recorded = await json(recordArgs);
      expect(recorded.lane).toBe(lane);
      expect(recorded.revision).toBe(previewRecord.expectedRevision + 1);
      expect(recorded.digest).toBe(fileHash);
      expect(await json(recordArgs)).toEqual(recorded);
      recordedOutputs[lane] = recorded;
    }
    expect(recordedOutputs["skill-review"].phase).toBe("authored");
    const authoredStatus = await json([
      "create",
      "status",
      "--project",
      project,
      "--json",
    ]);
    expect(authoredStatus.phase).toBe("authored");
    expect(authoredStatus.hashes.authoringSessionRevision).toBe(
      scaffolded.authoringSessionRevision + LANES.length,
    );
    const authoredNext = await json([
      "create",
      "next",
      "--project",
      project,
      "--json",
    ]);
    expect(authoredNext.phase).toBe("authored");
    expect(authoredNext.action).toBe("assemble");
    expect(authoredNext.promptPath).toBe(
      ".badger/create/prompts/11-assemble.md",
    );
    expect(authoredNext.outputPath).toBeNull();
    expect(authoredNext.blockers).toEqual([]);

    const beforeAssemblePreview = await snapshotTree(project);
    const assemblePreview = await json([
      "create",
      "assemble",
      "--project",
      project,
      "--json",
    ]);
    expect(await snapshotTree(project)).toEqual(beforeAssemblePreview);
    expect(assemblePreview.digest).toMatch(/^[a-f0-9]{64}$/u);
    const assembleWrong = await fail([
      "create",
      "assemble",
      "--project",
      project,
      "--digest",
      "0".repeat(64),
      "--confirm",
      "--json",
    ]);
    expect(assembleWrong.code).toBe(1);
    const assembleMissing = await fail([
      "create",
      "assemble",
      "--project",
      project,
      "--confirm",
      "--json",
    ]);
    expect(assembleMissing.code).toBe(1);
    const assembleArgs = [
      "create",
      "assemble",
      "--project",
      project,
      "--digest",
      assemblePreview.digest,
      "--confirm",
      "--json",
    ];
    const assembled = await json(assembleArgs);
    expect(assembled.phase).toBe("assembled");
    expect(assembled.assembledPackageHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(await json(assembleArgs)).toEqual(assembled);

    const evaluated = await json([
      "create",
      "evaluate",
      "--project",
      project,
      "--json",
    ]);
    expect(evaluated.passed).toBe(true);
    expect(evaluated.phase).toBe("evaluated");
    expect(evaluated.evaluationReportHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(evaluated.blockers).toEqual([]);
    expect(
      await json(["create", "evaluate", "--project", project, "--json"]),
    ).toEqual(evaluated);
    const evaluatedStatus = await json([
      "create",
      "status",
      "--project",
      project,
      "--json",
    ]);
    expect(evaluatedStatus.phase).toBe("evaluated");
    expect(evaluatedStatus.promptPath).toBe(
      ".badger/create/prompts/13-approve.md",
    );
    expect(evaluatedStatus.hashes.evaluationReportHash).toBe(
      evaluated.evaluationReportHash,
    );

    const approvePreview = await json([
      "create",
      "approve",
      "--project",
      project,
      "--reviewer",
      "authoring-provider",
      "--json",
    ]);
    expect(approvePreview.digest).toMatch(/^[a-f0-9]{64}$/u);
    const sameReviewer = await fail([
      "create",
      "approve",
      "--project",
      project,
      "--reviewer",
      "authoring-provider",
      "--digest",
      approvePreview.digest,
      "--confirm",
      "--json",
    ]);
    expect(sameReviewer.code).toBe(1);
    expect(sameReviewer.stderr).toMatch(
      /Publication reviewer must differ from the authoring reviewer/u,
    );
    expect(sameReviewer.stderr).toMatch(/badger approve/u);
    expect(
      (await json(["create", "status", "--project", project, "--json"])).phase,
    ).toBe("evaluated");

    const reviewerPreview = await json([
      "create",
      "approve",
      "--project",
      project,
      "--reviewer",
      "reviewer-one",
      "--json",
    ]);
    expect(reviewerPreview.digest).toMatch(/^[a-f0-9]{64}$/u);
    const approveMissing = await fail([
      "create",
      "approve",
      "--project",
      project,
      "--reviewer",
      "reviewer-one",
      "--confirm",
      "--json",
    ]);
    expect(approveMissing.code).toBe(1);
    const approveWrong = await fail([
      "create",
      "approve",
      "--project",
      project,
      "--reviewer",
      "reviewer-one",
      "--digest",
      "0".repeat(64),
      "--confirm",
      "--json",
    ]);
    expect(approveWrong.code).toBe(1);
    const approveArgs = [
      "create",
      "approve",
      "--project",
      project,
      "--reviewer",
      "reviewer-one",
      "--digest",
      reviewerPreview.digest,
      "--confirm",
      "--json",
    ];
    const approved = await json(approveArgs);
    expect(approved.phase).toBe("approved");
    expect(approved.reviewer).toBe("reviewer-one");
    expect(approved.reviewHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(await json(approveArgs)).toEqual(approved);

    const beforePublishPreview = await snapshotTree(project);
    const publishPreview = await json([
      "create",
      "publish",
      "--project",
      project,
      "--json",
    ]);
    expect(await snapshotTree(project)).toEqual(beforePublishPreview);
    expect(publishPreview.digest).toMatch(/^[a-f0-9]{64}$/u);
    const publishMissing = await fail([
      "create",
      "publish",
      "--project",
      project,
      "--confirm",
      "--json",
    ]);
    expect(publishMissing.code).toBe(1);
    const publishWrong = await fail([
      "create",
      "publish",
      "--project",
      project,
      "--digest",
      "0".repeat(64),
      "--confirm",
      "--json",
    ]);
    expect(publishWrong.code).toBe(1);
    const publishArgs = [
      "create",
      "publish",
      "--project",
      project,
      "--digest",
      publishPreview.digest,
      "--confirm",
      "--json",
    ];
    const published = await json(publishArgs);
    expect(published.phase).toBe("published");
    expect(published.publicationHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(published.path).toBe(".badger/published/primer-workflow");
    await fs.access(
      path.join(project, ".badger/published/primer-workflow/SKILL.md"),
    );
    expect(await json(publishArgs)).toEqual(published);
    createState = JSON.parse(await fs.readFile(createStatePath, "utf8"));
    expect(createState.phase).toBe("published");
    expect(createState.hashes.planHash).toBe(preview.planHash);
    expect(createState.hashes.proposalHash).toBe(preview.proposalHash);
    expect(createState.hashes.creatorStateHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(createState.hashes.generatedPackageHash).toMatch(/^[a-f0-9]{64}$/u);
    expect(createState.hashes.assembledPackageHash).toBe(
      assembled.assembledPackageHash,
    );
    expect(createState.hashes.evaluationReportHash).toBe(
      evaluated.evaluationReportHash,
    );
    expect(createState.hashes.reviewHash).toBe(approved.reviewHash);
    expect(createState.hashes.publicationHash).toBe(published.publicationHash);
    expect(createState.hashes.authoringSessionRevision).toBe(
      assembled.authoringSessionRevision,
    );
    expect(createState.confirmations.map((entry: any) => entry.phase)).toEqual([
      "planned",
      "scaffolded",
      "authoring",
      "authoring",
      "authoring",
      "authoring",
      "authoring",
      "authoring",
      "assembled",
      "approved",
      "published",
    ]);

    const evalResult = await json([
      "eval",
      "primer-workflow",
      "--project",
      project,
      "--json",
    ]);
    expect(evalResult.passed).toBe(true);
    const reviewResult = await json([
      "review",
      "primer-workflow",
      "--project",
      project,
      "--json",
    ]);
    expect(reviewResult.state).toBe("publishable");
    expect(reviewResult.blockers).toEqual([]);

    const beforeInstallPreview = await snapshotTree(project);
    const installPreview = await json([
      "create",
      "install",
      "--project",
      project,
      "--host",
      "claude",
      "--scope",
      "project",
      "--json",
    ]);
    expect(await snapshotTree(project)).toEqual(beforeInstallPreview);
    expect(installPreview.digest).toMatch(/^[a-f0-9]{64}$/u);
    await expect(fs.access(path.join(project, ".mcp.json"))).rejects.toThrow();
    const installMissing = await fail([
      "create",
      "install",
      "--project",
      project,
      "--host",
      "claude",
      "--scope",
      "project",
      "--confirm",
      "--json",
    ]);
    expect(installMissing.code).toBe(1);
    const installWrong = await fail([
      "create",
      "install",
      "--project",
      project,
      "--host",
      "claude",
      "--scope",
      "project",
      "--digest",
      "0".repeat(64),
      "--confirm",
      "--json",
    ]);
    expect(installWrong.code).toBe(1);
    const installArgs = [
      "create",
      "install",
      "--project",
      project,
      "--host",
      "claude",
      "--scope",
      "project",
      "--digest",
      installPreview.digest,
      "--confirm",
      "--json",
    ];
    const installed = await json(installArgs);
    expect(installed.phase).toBe("installed");
    expect(installed.digest).toBe(installPreview.digest);
    await fs.access(path.join(project, ".mcp.json"));
    await fs.access(
      path.join(project, ".claude/skills/badger-primer-workflow/SKILL.md"),
    );
    expect(await json(installArgs)).toEqual(installed);
    const installedStatus = await json([
      "create",
      "status",
      "--project",
      project,
      "--json",
    ]);
    expect(installedStatus.phase).toBe("installed");
    expect(installedStatus.promptPath).toBeNull();
    expect(installedStatus.outputPath).toBeNull();
  }, 180_000);

  it("scaffolds a source Skill when --skill is absent and localizes prompt statements", async () => {
    const temp = await makeTemp("badger-cli-create-scaffold-");
    const project = path.join(temp, "project");
    await fs.mkdir(project);
    const sop = path.join(temp, "sample-sop.md");
    const content = "# Sample SOP\n\nFollow this procedure.\n";
    await fs.writeFile(sop, content);
    const started = await json([
      "create",
      "start",
      "--project",
      project,
      "--document",
      sop,
      "--locale",
      "zh",
      "--json",
    ]);
    expect(started.name).toBe("sample-sop");
    expect(started.locale).toBe("zh");
    expect(started.skills).toEqual([
      expect.objectContaining({
        name: "sample-sop",
        location: "skills/sample-sop",
        hash: expect.stringMatching(/^[a-f0-9]{64}$/u),
      }),
    ]);
    const skillFile = await fs.readFile(
      path.join(project, "skills/sample-sop/SKILL.md"),
      "utf8",
    );
    expect(skillFile).toMatch(
      /^---\nname: sample-sop\ndescription: "Sample SOP"\n---\n/u,
    );
    const reference = await fs.readFile(
      path.join(project, "skills/sample-sop/references/sample-sop.md"),
      "utf8",
    );
    expect(reference).toBe(content);
    const prompt = await fs.readFile(
      path.join(project, ".badger/create/prompts/01-plan.md"),
      "utf8",
    );
    expect(prompt).toContain("FactoryPlan");
    expect(prompt).toContain("badger create status");
    expect(prompt).toContain("本人确认");
    const sourceCheck = await json([
      "source-check",
      "--project",
      project,
      "--skill",
      "sample-sop=skills/sample-sop",
      "--json",
    ]);
    expect(sourceCheck.candidates[0].status).toBe("available");
  });

  it("names the earliest invalidated phase and rerun command when a document or Skill changes", async () => {
    const temp = await makeTemp("badger-cli-create-drift-");
    const project = path.join(temp, "project");
    await fs.mkdir(project);
    const sourcesRoot = path.join(temp, "sources");
    const skillRoot = path.join(sourcesRoot, "primer-design");
    await fs.mkdir(skillRoot, { recursive: true });
    const skillFile = path.join(skillRoot, "SKILL.md");
    await fs.writeFile(
      skillFile,
      "---\nname: primer-design\ndescription: Primer design.\n---\n\n# Primer Design\n\nDesign primers.\n",
    );
    const sop = path.join(temp, "primer-sop.md");
    await fs.writeFile(sop, "# Primer Library SOP\n\nDesign primers.\n");
    await run([
      "create",
      "start",
      "--project",
      project,
      "--document",
      sop,
      "--skill",
      `primer-design=${skillRoot}`,
      "--source-root",
      sourcesRoot,
      "--name",
      "primer-workflow",
      "--json",
    ]);
    const plan = planFixture({
      goal: "Design a primer workflow.",
      workflowName: "primer-workflow",
      skillName: "primer-design",
      skillLocation: skillRoot,
    });
    await fs.writeFile(
      path.join(project, ".badger/create/plan.json"),
      JSON.stringify(plan, null, 2),
    );
    const preview = await json([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--json",
    ]);
    await run([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--proposal",
      preview.proposalHash,
      "--confirm",
      "--json",
    ]);
    const scaffoldPreview = await json([
      "create",
      "scaffold",
      "--project",
      project,
      "--json",
    ]);
    await run([
      "create",
      "scaffold",
      "--project",
      project,
      "--digest",
      scaffoldPreview.digest,
      "--confirm",
      "--json",
    ]);

    const documentPath = path.join(
      project,
      "sources/documents/1-primer-sop.md",
    );
    await fs.appendFile(documentPath, "\nNew evidence.\n");
    const nextAfterDocument = await json([
      "create",
      "next",
      "--project",
      project,
      "--json",
    ]);
    expect(nextAfterDocument.phase).toBe("planned");
    expect(nextAfterDocument.action).toBe("initialize");
    expect(nextAfterDocument.promptPath).toBe(
      ".badger/create/prompts/02-init.md",
    );
    expect(nextAfterDocument.blockers.join("\n")).toContain(
      "Invalidated phase: planned",
    );
    expect(nextAfterDocument.blockers.join("\n")).toContain(
      `badger create plan --project ${project} --file .badger/create/plan.json`,
    );
    const refusedScaffold = await fail([
      "create",
      "scaffold",
      "--project",
      project,
      "--digest",
      scaffoldPreview.digest,
      "--confirm",
      "--json",
    ]);
    expect(refusedScaffold.code).toBe(1);
    expect(refusedScaffold.stderr).toContain("Invalidated phase: planned");
    expect(refusedScaffold.stderr).toContain("badger create plan");

    const afterDocumentPreview = await json([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--json",
    ]);
    expect(afterDocumentPreview.proposalHash).toBe(preview.proposalHash);
    const reinitialized = await json([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--proposal",
      afterDocumentPreview.proposalHash,
      "--confirm",
      "--json",
    ]);
    expect(reinitialized.phase).toBe("initialized");
    const stateAfterReinit = await json([
      "create",
      "status",
      "--project",
      project,
      "--json",
    ]);
    expect(stateAfterReinit.phase).toBe("initialized");
    expect(stateAfterReinit.hashes.generatedPackageHash).toBeUndefined();
    expect(stateAfterReinit.documents[0].hash).toBe(
      sha256(await fs.readFile(documentPath)),
    );

    await fs.appendFile(skillFile, "\nExtra guidance.\n");
    const nextAfterSkill = await json([
      "create",
      "next",
      "--project",
      project,
      "--json",
    ]);
    expect(nextAfterSkill.phase).toBe("planned");
    expect(nextAfterSkill.blockers.join("\n")).toContain(
      "Skill changed since plan confirmation: primer-design",
    );
    expect(nextAfterSkill.blockers.join("\n")).toContain(
      `badger create plan --project ${project} --file .badger/create/plan.json`,
    );
    const skillPreview = await json([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--json",
    ]);
    expect(skillPreview.proposalHash).not.toBe(preview.proposalHash);
    const staleConfirm = await fail([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--proposal",
      preview.proposalHash,
      "--confirm",
      "--json",
    ]);
    expect(staleConfirm.code).toBe(1);
    expect(staleConfirm.stderr).toMatch(/does not match/iu);
    const reconfirmed = await json([
      "create",
      "plan",
      "--project",
      project,
      "--file",
      ".badger/create/plan.json",
      "--proposal",
      skillPreview.proposalHash,
      "--confirm",
      "--json",
    ]);
    expect(reconfirmed.phase).toBe("initialized");
    expect(reconfirmed.proposalHash).toBe(skillPreview.proposalHash);
    const finalStatus = await json([
      "create",
      "status",
      "--project",
      project,
      "--json",
    ]);
    expect(finalStatus.phase).toBe("initialized");
    expect(finalStatus.hashes.proposalHash).toBe(skillPreview.proposalHash);
    expect(finalStatus.skills[0].hash).toMatch(/^[a-f0-9]{64}$/u);
  }, 120_000);
});
