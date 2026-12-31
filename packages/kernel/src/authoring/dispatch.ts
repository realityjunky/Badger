import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CreatorState } from "../types.js";
import { atomicWrite, isWithin, sha256, stableValue } from "../util.js";
import {
  inspectProtectedProjectPath,
  readProtectedProjectFile,
} from "../engine/protected-project-path.js";
import { atomicWriteContainedText } from "../engine/contained-atomic-write.js";
import { deriveAuthoringPlan } from "./plan.js";
import { packageImplementationPath } from "./findings.js";
import { localFindingHandoff } from "./finding-history.js";
import { guidanceNodePath, nodeContractMarkdown } from "./node-contract.js";
import { manualAuthoringLaneOutput } from "./manual-fixture.js";
import { readState } from "../factory/state.js";
import {
  AUTHORING_INPUT_LIMIT_BYTES,
  AUTHORING_OUTPUT_LIMIT_BYTES,
  MAX_ARTIFACT_BYTES,
  authoringFragmentPath,
  authoringPlanPath,
  authoringSessionPath,
  authoringSessionGateway,
  recordAuthoringFile,
  readAuthoringPlan,
} from "./lifecycle.js";
import type {
  AuthoringLaneId,
  AuthoringLaneOutput,
  AuthoringPlan,
  AuthoringRecord,
} from "./types.js";

export { AUTHORING_OUTPUT_LIMIT_BYTES } from "./lifecycle.js";

export interface AuthoringProviderCapabilities {
  writeCreatorState: false;
  modifyGeneratedPackage: false;
  executeCandidateSkills: false;
  publish: false;
  distribute: false;
  accessCredentials: false;
}

export interface AuthoringHandoff {
  schemaVersion: 1;
  kind: "authoring-handoff";
  workflow: string;
  lane: AuthoringLaneId;
  roleBriefPath: string;
  sharedBriefPath: string;
  inputPaths: string[];
  commonInputPath: string;
  confirmedProposal: { path: string; hash: string; limitBytes: number };
  semanticDossier?: { path: string; pointer: "/semanticDossier"; hash: string };
  outputPath: string;
  outputLimitBytes: number;
  dependencies: AuthoringLaneId[];
  reviewMaterials?: {
    phase: "pre-assembly" | "assembled";
    fragments: {
      lane: AuthoringLaneId;
      leaf: string;
      path: string;
      sha256: string;
    }[];
    hook: { leaf: string; path: string; sha256: string };
    hookImplementation: { leaf: string; path: string; sha256: string };
  };
  upstreamRecords: Array<{
    lane: AuthoringLaneId;
    path: string;
    status: string;
    authoringInputHash: string;
    semanticDossierHash?: string;
  }>;
  writerMaterials?: {
    reviewBriefPath?: string;
    workflowProtocolPath: string;
    fragments: NonNullable<AuthoringHandoff["reviewMaterials"]>["fragments"];
  };
  nodeContext?: Array<{
    id: string;
    responsibility: unknown;
    artifactPath?: string;
    contractMarkdown?: string;
  }>;
  hashes: {
    protocolHash: string;
    authoringPlanHash: string;
    workflowProtocolHash: string;
    sourceEvidenceHash: string;
    authoringInputHash: string;
    semanticDossierHash?: string;
  };
  capabilities: AuthoringProviderCapabilities;
}

export interface BuildAuthoringHandoffOptions {
  includeWriterMaterials?: boolean;
  state: CreatorState;
  lane: AuthoringLaneId;
  outputPath: string;
}

export interface ManualAuthoringFixtureOptions {
  state: CreatorState;
  outputRoot?: string;
}

const CAPABILITIES: AuthoringProviderCapabilities = {
  writeCreatorState: false,
  modifyGeneratedPackage: false,
  executeCandidateSkills: false,
  publish: false,
  distribute: false,
  accessCredentials: false,
};

function capabilities(): AuthoringProviderCapabilities {
  return { ...CAPABILITIES };
}

async function resolvePackageAsset(relativePath: string): Promise<string> {
  const moduleDirectory = path.dirname(fileURLToPath(import.meta.url));
  const candidates = [
    path.resolve(
      moduleDirectory,
      "../../assets/skills/badger-create",
      relativePath,
    ),
    path.resolve(
      moduleDirectory,
      "../../../assets/skills/badger-create",
      relativePath,
    ),
  ];
  for (const candidate of candidates) {
    try {
      const stats = await fs.lstat(candidate);
      if (stats.isFile()) return candidate;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
    }
  }
  throw new Error(`Authoring role brief is missing: ${relativePath}`);
}

async function resolveRoleBrief(
  packageRoot: string,
  relativePath: string,
): Promise<string> {
  const generatedPath = path.resolve(packageRoot, relativePath);
  try {
    const stats = await fs.lstat(generatedPath);
    if (stats.isFile()) return generatedPath;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  return resolvePackageAsset(relativePath);
}

async function outputPathFor(
  options: BuildAuthoringHandoffOptions,
): Promise<string> {
  const outputPath = path.resolve(options.outputPath);
  const protectedRoot = path.join(options.state.projectRoot, ".badger");
  if (isWithin(protectedRoot, outputPath))
    throw new Error("Authoring provider output cannot be inside .badger state");
  if (
    options.state.generated &&
    (isWithin(options.state.generated.packageRoot, outputPath) ||
      isWithin(
        await fs.realpath(options.state.generated.packageRoot),
        outputPath,
      ))
  )
    throw new Error(
      "Authoring provider output cannot modify the generated package",
    );
  if (outputPath.includes("\0"))
    throw new Error("Authoring provider output path is invalid");
  await assertHandoffPath(outputPath);
  return outputPath;
}

async function assertHandoffPath(file: string): Promise<void> {
  const root = path.parse(file).root;
  await inspectProtectedProjectPath(root, path.relative(root, file), {
    label: "Authoring handoff path",
    expected: "file",
  });
}

function commonInputPath(outputPath: string): string {
  return path.join(
    path.dirname(outputPath),
    `.${path.basename(outputPath)}.common-input.json`,
  );
}

export async function buildAuthoringHandoff(
  options: BuildAuthoringHandoffOptions,
): Promise<AuthoringHandoff> {
  if (!options.state.generated || !options.state.authoring)
    throw new Error("Generate the workflow scaffold before dispatch");
  const plan = await readAuthoringPlan(options.state);
  const lane = plan.lanes.find((item) => item.id === options.lane);
  if (!lane) throw new Error(`Unknown authoring lane: ${options.lane}`);
  const decision = await authoringSessionGateway().decide({
    state: options.state,
    operation: "dispatch",
    lane: options.lane,
  });
  if (!decision.allowed) {
    throw new Error(
      `Authoring lane ${options.lane} is not dispatchable:\n${decision.blockers.join("\n")}`,
    );
  }
  const outputPath = await outputPathFor(options);
  if (outputPath.length > 4096)
    throw new Error("Authoring provider output path is too long");
  const packageRoot = options.state.generated.packageRoot;
  const roleBriefPath = await resolveRoleBrief(packageRoot, lane.brief);
  const sharedBriefPath = await resolvePackageAsset(
    "reference/authoring-subagents.md",
  );
  const baseInputPaths = [
    roleBriefPath,
    sharedBriefPath,
    authoringPlanPath(options.state),
    path.join(packageRoot, "reference", "workflow-protocol.json"),
    path.join(packageRoot, "reference", "resolved-skills.json"),
    ...lane.dependencies.map((dependency) =>
      path.join(
        authoringSessionPath(options.state),
        "records",
        `${dependency}.json`,
      ),
    ),
  ];
  const packageInputPaths = [
    ...(options.state.generated.implementationFiles ?? []).map((file) =>
      path.join(packageRoot, packageImplementationPath(file.path)),
    ),
    path.join(packageRoot, "reference", "authoring-lanes.json"),
    path.join(packageRoot, "reference", "composition-report.md"),
    ...(options.lane === "script"
      ? [
          path.join(packageRoot, "scripts", "workflow-state.mjs"),
          path.join(packageRoot, "scripts", "workflow-guard.mjs"),
          path.join(packageRoot, "scripts", "workflow-handoff.mjs"),
          path.join(packageRoot, "scripts", "badger-plan.mjs"),
          path.join(packageRoot, "scripts", "badger-check.mjs"),
          path.join(packageRoot, "scripts", "badger-hook-guard.mjs"),
        ]
      : []),
    ...plan.lanes
      .filter(
        (candidate) =>
          candidate.id === options.lane || options.lane === "skill-review",
      )
      .flatMap((candidate) =>
        candidate.contentLeaves.map((leaf) => {
          const relative = leaf.startsWith("../") ? leaf.slice(3) : leaf;
          return path.join(packageRoot, relative);
        }),
      ),
  ];
  const inputPaths = [...new Set([...baseInputPaths, ...packageInputPaths])];
  const commonPath = commonInputPath(outputPath);
  const proposal = options.state.confirmedProposal;
  if (
    !proposal ||
    deriveAuthoringPlan({ proposal, depth: plan.depth }).authoringPlanHash !==
      plan.authoringPlanHash
  )
    throw new Error(
      "Confirmed proposal is missing or stale for authoring handoff",
    );
  const proposalContent = JSON.stringify(stableValue(proposal), null, 2) + "\n";
  if (Buffer.byteLength(proposalContent, "utf8") > AUTHORING_INPUT_LIMIT_BYTES)
    throw new Error("Confirmed proposal exceeds the authoring input limit");
  const proposalHash = sha256(proposalContent);
  const proposalPath = path.join(
    path.dirname(outputPath),
    `.${path.basename(outputPath)}.proposal-${proposalHash}.json`,
  );
  const confirmedProposal = {
    path: proposalPath,
    hash: proposalHash,
    limitBytes: AUTHORING_INPUT_LIMIT_BYTES,
  };
  await assertHandoffPath(commonPath);
  await assertHandoffPath(proposalPath);
  const semanticDossier = plan.semanticDossierHash
    ? {
        path: authoringPlanPath(options.state),
        pointer: "/semanticDossier" as const,
        hash: plan.semanticDossierHash,
      }
    : undefined;
  const fragments: NonNullable<
    AuthoringHandoff["reviewMaterials"]
  >["fragments"] = [];
  const mappedWriter =
    options.includeWriterMaterials &&
    options.lane === "workflow-entry" &&
    !!plan.semanticDossier?.workingDossier?.content.contract;
  const combined = mappedWriter && plan.depth === "quick";
  const materialDependencies = combined
    ? plan.lanes
        .find((item) => item.id === "skill-review")!
        .dependencies.filter(
          (id) => id !== "workflow-entry" && id !== "skill-core",
        )
    : mappedWriter
      ? [...new Set<AuthoringLaneId>([...lane.dependencies, "pause-points"])]
      : lane.dependencies;
  const materialRecords = await Promise.all(
    materialDependencies.map(async (dependency) => {
      const recordPath = path.join(
        authoringSessionPath(options.state),
        "records",
        `${dependency}.json`,
      );
      const record = JSON.parse(
        await fs.readFile(recordPath, "utf8"),
      ) as AuthoringRecord;
      if (
        options.lane === "skill-review" ||
        (mappedWriter && dependency === "pause-points")
      ) {
        const owner = plan.lanes.find((item) => item.id === dependency)!;
        for (const leaf of owner.contentLeaves) {
          const hash = record.artifacts.find(
            (artifact) => artifact.path === leaf && artifact.present,
          )?.contentHash;
          if (!hash || !/^[a-f0-9]{64}$/u.test(hash))
            throw new Error(`Missing accepted review fragment: ${leaf}`);
          const file = authoringFragmentPath(
            options.state,
            dependency,
            leaf,
            hash,
          );
          const { bytes } = await readProtectedProjectFile(
            options.state.projectRoot,
            path
              .relative(options.state.projectRoot, file)
              .split(path.sep)
              .join("/"),
            MAX_ARTIFACT_BYTES,
            { label: "Accepted authoring fragment" },
          );
          if (sha256(bytes) !== hash)
            throw new Error(`Accepted review fragment has changed: ${leaf}`);
          fragments.push({ lane: dependency, leaf, path: file, sha256: hash });
        }
      }
      return {
        lane: dependency,
        path: recordPath,
        status: record.status,
        authoringInputHash: record.authoringInputHash,
        ...(record.semanticDossierHash
          ? { semanticDossierHash: record.semanticDossierHash }
          : {}),
      };
    }),
  );
  const upstreamRecords = materialRecords.filter(
    (record) => combined || lane.dependencies.includes(record.lane),
  );
  const workflow = proposal.workflow;
  const nodeContext =
    options.lane === "skill-core"
      ? workflow.nodes
          .filter((node) => !node.disabled)
          .map((node) => ({
            id: node.id,
            responsibility:
              plan.semanticDossier?.nodes.find(
                (occurrence) => occurrence.id === node.id,
              )?.responsibility ?? node.responsibility,
            artifactPath: "../" + guidanceNodePath(workflow, node),
            contractMarkdown: nodeContractMarkdown(workflow, node),
          }))
      : undefined;
  const writerMaterials = mappedWriter
    ? {
        ...(combined && {
          reviewBriefPath: await resolveRoleBrief(
            packageRoot,
            plan.lanes.find((item) => item.id === "skill-review")!.brief,
          ),
        }),
        workflowProtocolPath: path.join(
          packageRoot,
          "reference",
          "workflow-protocol.json",
        ),
        fragments,
      }
    : undefined;
  if (writerMaterials) inputPaths.push(...fragments.map((item) => item.path));
  if (writerMaterials?.reviewBriefPath) {
    inputPaths.push(
      writerMaterials.reviewBriefPath,
      ...upstreamRecords.map((record) => record.path),
    );
  }
  let reviewMaterials: AuthoringHandoff["reviewMaterials"];
  if (options.lane === "skill-review" || combined) {
    inputPaths.push(
      path.join(packageRoot, "reference", "package-inventory.json"),
    );
    const [hook, hookImplementation] = await Promise.all(
      ["scripts/badger-hook-guard.mjs", "scripts/workflow-guard.mjs"].map(
        async (leaf) => {
          const inventory = options.state.generated!.inventory?.find(
            (file) => file.path === leaf,
          );
          const { bytes } = await readProtectedProjectFile(
            packageRoot,
            leaf,
            AUTHORING_INPUT_LIMIT_BYTES,
            { label: "Generated review hook" },
          );
          const hash = sha256(bytes);
          if (!inventory || inventory.sha256 !== hash)
            throw new Error(
              "Generated review hook differs from its inventory: " + leaf,
            );
          return { leaf, path: path.join(packageRoot, leaf), sha256: hash };
        },
      ),
    );
    fragments.sort((left, right) => left.path.localeCompare(right.path));
    reviewMaterials = {
      phase: options.state.generated.assembledPackageHash
        ? "assembled"
        : "pre-assembly",
      fragments,
      hook,
      hookImplementation,
    };
    inputPaths.push(
      ...fragments.map((item) => item.path),
      hook.path,
      hookImplementation.path,
    );
  }
  const handoffInputPaths = [commonPath, proposalPath, ...new Set(inputPaths)];
  const findingHistory = await localFindingHandoff(options.state, options.lane);
  const commonContent =
    JSON.stringify(
      {
        schemaVersion: 1,
        kind: "authoring-common-input",
        ...(findingHistory.length && { findingHistory }),
        ...(semanticDossier ? { semanticDossier } : {}),
        workflow: plan.name,
        lane: options.lane,
        inputPaths: handoffInputPaths,
        roleBriefPath,
        sharedBriefPath,
        goal: options.state.confirmedProposal?.goal ?? "",
        confirmedProposal,
        upstreamRecords,
        ...(writerMaterials && { writerMaterials }),
        ...(reviewMaterials && { reviewMaterials }),
        ...(nodeContext ? { nodeContext } : {}),
        hashes: {
          protocolHash: plan.protocolHash,
          authoringPlanHash: plan.authoringPlanHash,
          workflowProtocolHash: plan.workflowProtocolHash,
          sourceEvidenceHash: plan.sourceEvidenceHash,
          authoringInputHash: options.state.authoring.authoringInputHash,
          ...(plan.semanticDossierHash
            ? { semanticDossierHash: plan.semanticDossierHash }
            : {}),
        },
        output: {
          path: outputPath,
          limitBytes: AUTHORING_OUTPUT_LIMIT_BYTES,
        },
        capabilities: capabilities(),
      },
      null,
      2,
    ) + "\n";
  if (Buffer.byteLength(commonContent, "utf8") > AUTHORING_INPUT_LIMIT_BYTES)
    throw new Error("Authoring common input exceeds its limit");
  await atomicWriteContainedText(proposalPath, proposalContent, {
    containedRoot: path.parse(proposalPath).root,
  });
  await atomicWriteContainedText(commonPath, commonContent, {
    containedRoot: path.parse(commonPath).root,
  });
  return {
    schemaVersion: 1,
    kind: "authoring-handoff",
    workflow: plan.name,
    lane: options.lane,
    roleBriefPath,
    sharedBriefPath,
    inputPaths: handoffInputPaths,
    commonInputPath: commonPath,
    confirmedProposal,
    ...(semanticDossier ? { semanticDossier } : {}),
    outputPath,
    outputLimitBytes: AUTHORING_OUTPUT_LIMIT_BYTES,
    dependencies: [...lane.dependencies],
    upstreamRecords,
    ...(writerMaterials && { writerMaterials }),
    ...(reviewMaterials && { reviewMaterials }),
    ...(nodeContext ? { nodeContext } : {}),
    hashes: {
      protocolHash: plan.protocolHash,
      authoringPlanHash: plan.authoringPlanHash,
      workflowProtocolHash: plan.workflowProtocolHash,
      sourceEvidenceHash: plan.sourceEvidenceHash,
      authoringInputHash: options.state.authoring.authoringInputHash,
      ...(plan.semanticDossierHash
        ? { semanticDossierHash: plan.semanticDossierHash }
        : {}),
    },
    capabilities: capabilities(),
  };
}

async function dispatchFixtureLane(
  state: CreatorState,
  plan: AuthoringPlan,
  lane: AuthoringLaneId,
  outputRoot: string,
): Promise<void> {
  const outputPath = path.join(outputRoot, `${lane}.json`);
  await buildAuthoringHandoff({ state, lane, outputPath });
  await atomicWrite(
    outputPath,
    JSON.stringify(manualAuthoringLaneOutput(state, plan, lane), null, 2) +
      "\n",
  );
  await recordAuthoringFile({
    state,
    lane,
    file: outputPath,
    confirmed: true,
  });
}

export async function runManualAuthoringFixture(
  options: ManualAuthoringFixtureOptions,
): Promise<CreatorState> {
  const plan = await readAuthoringPlan(options.state);
  const temporaryRoot =
    options.outputRoot ??
    (await fs.mkdtemp(path.join(os.tmpdir(), "badger-authoring-provider-")));
  try {
    await Promise.all(
      plan.dag.wave1.map((lane) =>
        dispatchFixtureLane(options.state, plan, lane, temporaryRoot),
      ),
    );
    await Promise.all(
      plan.dag.wave2.map((lane) =>
        dispatchFixtureLane(options.state, plan, lane, temporaryRoot),
      ),
    );
    await dispatchFixtureLane(
      options.state,
      plan,
      plan.dag.barrier[0],
      temporaryRoot,
    );
    const state = await readState(
      options.state.projectRoot,
      options.state.name,
    );
    Object.assign(options.state, state);
    return state;
  } finally {
    if (!options.outputRoot)
      await fs.rm(temporaryRoot, { recursive: true, force: true });
  }
}
