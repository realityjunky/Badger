import { promises as fs } from "node:fs";
import os from "node:os";
import path from "node:path";
import type {
  AuthoringLaneId,
  AuthoringPlan,
  AuthoringRecord,
} from "../authoring/types.js";
import {
  authoringReadiness,
  authoringSessionGateway,
  readAuthoringPlan,
} from "../authoring/index.js";
import { generateFromApprovedProposal } from "../factory/approved-generation.js";
import { buildProposal } from "../factory/proposal.js";
import {
  creatorStateHash,
  initializeState,
  readState,
} from "../factory/state.js";
import { evaluatePackage } from "../eval/run.js";
import {
  approveReview,
  publishState,
  reviewState,
} from "../publish/lifecycle.js";
import { createPackageSnapshot } from "../publish/package-snapshot.js";
import { checkSkillSources } from "../skill/find.js";
import type {
  CreatorState,
  FactoryProposal,
  SkillSourceDeclaration,
} from "../types.js";
import { atomicWrite, hashDirectory, sha256 } from "../util.js";
import { isWorkflowName, slug } from "../workflow/name.js";
import {
  CREATE_AUTHORING_DIR,
  CREATE_PLAN_PATH,
  checkCreateSkills,
  createLaneOutputRelativePath,
  createPromptFile,
  createPromptRelativePath,
  isHash,
  phaseAtLeast,
  PHASE_ORDER,
  readCreateState,
  readCreateStateOptional,
  relativeProjectPath,
  resolveIdentity,
  resolveInputPath,
  sha256File,
  writeCreateState,
  type CreateCommands,
  type CreateConfirmation,
  type CreateDocument,
  type CreateHashes,
  type CreateNextInfo,
  type CreatePhase,
  type CreateSkill,
  type CreateState,
  type ReportedPhase,
} from "./state.js";
import {
  CREATE_PROMPT_FILES,
  LANE_PROMPT_FILES,
  renderApprovePrompt,
  renderAssemblePrompt,
  renderAuthoringPrompt,
  renderEvaluatePrompt,
  renderInitPrompt,
  renderInstallPrompt,
  renderLanePrompt,
  renderPlanPrompt,
  renderPublishPrompt,
  renderScaffoldPrompt,
  type PromptContext,
} from "./prompts.js";

const LANE_IDS: readonly AuthoringLaneId[] = [
  "script",
  "reference",
  "pause-points",
  "workflow-entry",
  "skill-core",
  "skill-review",
];

const INSTALL_HOSTS = ["claude", "codex", "workbuddy", "antigravity"] as const;
const INSTALL_SCOPES = ["project", "user"] as const;

interface BaseCreateOptions {
  project?: string;
  json?: boolean;
}

interface ConfirmCreateOptions extends BaseCreateOptions {
  confirm?: boolean | string;
  digest?: string;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function projectArgOf(options: BaseCreateOptions): string {
  return options.project ?? ".";
}

function cliValue(value: string): string {
  return /\s/u.test(value) ? JSON.stringify(value) : value;
}

function commandPrefix(projectArg: string): string {
  return `badger create`;
}

function projectFlag(projectArg: string): string {
  return `--project ${cliValue(projectArg)}`;
}

function confirmationOf(options: ConfirmCreateOptions): {
  confirmed: boolean;
  digest?: string;
} {
  if (options.confirm === undefined || options.confirm === false)
    return { confirmed: false };
  const inline =
    typeof options.confirm === "string" ? options.confirm.trim() : undefined;
  const digest = options.digest?.trim() || inline;
  if (options.digest && inline && options.digest.trim() !== inline)
    throw new Error("Conflicting confirmation digests were provided");
  return { confirmed: true, ...(digest ? { digest } : {}) };
}

function requireDigest(
  options: ConfirmCreateOptions,
  expected: string,
  label: string,
): void {
  const confirmation = confirmationOf(options);
  if (!confirmation.confirmed) return;
  if (!confirmation.digest)
    throw new Error(
      `${label} confirmation requires the exact preview digest; run the preview command and pass --digest <digest> with --confirm`,
    );
  if (confirmation.digest !== expected)
    throw new Error(
      `${label} confirmation digest does not match the preview: expected ${expected}, received ${confirmation.digest}. Run the preview command and confirm the exact digest.`,
    );
}

function parseSkillDeclaration(value: string): SkillSourceDeclaration {
  const separator = value.indexOf("=");
  if (separator <= 0 || separator === value.length - 1)
    throw new Error(
      `Invalid Skill source declaration: ${value}. Use name=location.`,
    );
  return {
    name: value.slice(0, separator).trim(),
    location: value.slice(separator + 1).trim(),
  };
}

function documentTitle(content: string, fallback: string): string {
  const match = /^#\s+(.+?)\s*#*\s*$/mu.exec(content);
  const title = match?.[1]?.trim();
  return title || fallback;
}

function skillSlug(title: string): string {
  const value = slug(title)
    .replace(/[^a-z0-9-]+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  if (!value) return "source-skill";
  return /^[a-z]/u.test(value) ? value : `skill-${value}`;
}

function workflowName(value: string, fallback: string): string {
  const normalized = value
    .toLowerCase()
    .replace(/[^a-z0-9-]+/gu, "-")
    .replace(/-+/gu, "-")
    .replace(/^-+|-+$/gu, "");
  const base = /^[a-z]/u.test(normalized)
    ? normalized
    : `workflow-${normalized}`;
  const padded = base.length < 2 ? `${base}-workflow` : base;
  const candidate = padded.slice(0, 64).replace(/-+$/gu, "");
  if (isWorkflowName(candidate)) return candidate;
  return fallback;
}

async function writePrompt(
  root: string,
  file: string,
  content: string,
): Promise<void> {
  await atomicWrite(createPromptFile(root, file), content);
}

async function writePromptFor(
  root: string,
  state: CreateState,
  projectArg: string,
  file: string,
): Promise<void> {
  const context: PromptContext = { projectArg, root, state };
  const renderers: Record<string, (context: PromptContext) => string> = {
    [CREATE_PROMPT_FILES.plan]: renderPlanPrompt,
    [CREATE_PROMPT_FILES.init]: renderInitPrompt,
    [CREATE_PROMPT_FILES.scaffold]: renderScaffoldPrompt,
    [CREATE_PROMPT_FILES.authoring]: renderAuthoringPrompt,
    [CREATE_PROMPT_FILES.assemble]: renderAssemblePrompt,
    [CREATE_PROMPT_FILES.evaluate]: renderEvaluatePrompt,
    [CREATE_PROMPT_FILES.approve]: renderApprovePrompt,
    [CREATE_PROMPT_FILES.publish]: renderPublishPrompt,
    [CREATE_PROMPT_FILES.install]: renderInstallPrompt,
  };
  const render = renderers[file];
  if (!render) throw new Error(`Unknown create prompt file: ${file}`);
  await writePrompt(root, file, render(context));
}

async function readKernelState(
  root: string,
  name: string,
): Promise<CreatorState | null> {
  try {
    return await readState(root, name);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function phasePlan(
  phase: ReportedPhase,
  projectArg: string,
  state: CreateState,
): Pick<CreateNextInfo, "action" | "promptPath" | "outputPath" | "commands"> {
  const project = projectFlag(projectArg);
  switch (phase) {
    case "started":
      return {
        action: "plan",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.plan),
        outputPath: state.planFile,
        commands: { preview: null, confirm: null },
      };
    case "planned": {
      const preview = `${commandPrefix(projectArg)} plan ${project} --file ${state.planFile}`;
      return {
        action: "initialize",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.init),
        outputPath: null,
        commands: {
          preview,
          confirm: `${preview} --proposal <hash> --confirm`,
        },
      };
    }
    case "initialized": {
      const preview = `${commandPrefix(projectArg)} scaffold ${project}`;
      return {
        action: "scaffold",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.scaffold),
        outputPath: null,
        commands: {
          preview,
          confirm: `${preview} --digest <digest> --confirm`,
        },
      };
    }
    case "scaffolded":
    case "authoring":
      return {
        action: "authoring",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.authoring),
        outputPath: null,
        commands: {
          preview: `${commandPrefix(projectArg)} authoring ${project}`,
          confirm: null,
        },
      };
    case "authored": {
      const preview = `${commandPrefix(projectArg)} assemble ${project}`;
      return {
        action: "assemble",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.assemble),
        outputPath: null,
        commands: {
          preview,
          confirm: `${preview} --digest <digest> --confirm`,
        },
      };
    }
    case "assembled":
      return {
        action: "evaluate",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.evaluate),
        outputPath: null,
        commands: {
          preview: `${commandPrefix(projectArg)} evaluate ${project}`,
          confirm: null,
        },
      };
    case "evaluated": {
      const preview = `${commandPrefix(projectArg)} approve ${project} --reviewer <id>`;
      return {
        action: "approve",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.approve),
        outputPath: null,
        commands: {
          preview,
          confirm: `${preview} --digest <digest> --confirm`,
        },
      };
    }
    case "approved": {
      const preview = `${commandPrefix(projectArg)} publish ${project}`;
      return {
        action: "publish",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.publish),
        outputPath: null,
        commands: {
          preview,
          confirm: `${preview} --digest <digest> --confirm`,
        },
      };
    }
    case "published": {
      const preview = `${commandPrefix(projectArg)} install ${project} --host <id> --scope <project|user>`;
      return {
        action: "install",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.install),
        outputPath: null,
        commands: {
          preview,
          confirm: `${preview} --digest <digest> --confirm`,
        },
      };
    }
    case "installed":
      return {
        action: "done",
        promptPath: null,
        outputPath: null,
        commands: { preview: null, confirm: null },
      };
  }
}

type InvalidationPhase =
  | "planned"
  | "initialized"
  | "authored"
  | "assembled"
  | "evaluated"
  | "approved";

interface Invalidation {
  phase: InvalidationPhase;
  action: string;
  promptPath: string | null;
  outputPath: string | null;
  command: string;
  blockers: string[];
  commands: CreateCommands;
}

function makeInvalidation(
  phase: InvalidationPhase,
  reason: string,
  projectArg: string,
  state: CreateState,
): Invalidation {
  const plan = phasePlan(phase, projectArg, state);
  const command = plan.commands.preview ?? "";
  const message = `Invalidated phase: ${phase}. Rerun: ${command}. ${reason}`;
  return {
    phase,
    action: plan.action,
    promptPath: plan.promptPath,
    outputPath: plan.outputPath,
    command,
    blockers: [message],
    commands: plan.commands,
  };
}

function staleAuthoringBlocker(blockers: readonly string[]): string[] {
  const patterns = [
    /Source evidence drift/iu,
    /Authoring input evidence is stale/iu,
    /regenerate the scaffold/iu,
    /regenerate and re-record/iu,
    /GENERATOR_REGENERATION_REQUIRED|generator contract changed/iu,
    /Generated scaffold is stale/iu,
    /Generated scaffold is missing/iu,
    /Authoring session is missing/iu,
    /Authoring session recovery required/iu,
    /Assembled package changed outside/iu,
  ];
  return blockers.filter((blocker) =>
    patterns.some((pattern) => pattern.test(blocker)),
  );
}

async function assessInvalidation(
  root: string,
  state: CreateState,
  projectArg: string,
): Promise<Invalidation | null> {
  if (state.phase === "started") return null;
  for (const document of state.documents) {
    let hash: string | null = null;
    try {
      hash = sha256(
        await fs.readFile(
          path.isAbsolute(document.path)
            ? document.path
            : path.resolve(root, document.path),
        ),
      );
    } catch {
      hash = null;
    }
    if (hash === null)
      return makeInvalidation(
        "planned",
        `Document is missing since plan confirmation: ${document.path}.`,
        projectArg,
        state,
      );
    if (hash !== document.hash)
      return makeInvalidation(
        "planned",
        `Document changed since plan confirmation: ${document.path}.`,
        projectArg,
        state,
      );
  }
  const checkedSkills = await checkCreateSkills(root, state);
  for (const skill of state.skills) {
    const checked = checkedSkills.find((item) => item.name === skill.name);
    if (!checked || checked.status !== "available")
      return makeInvalidation(
        "planned",
        `Skill source is unavailable or invalid: ${skill.name}${
          checked?.blockers.length ? ` (${checked.blockers.join("; ")})` : ""
        }.`,
        projectArg,
        state,
      );
    if (skill.hash && checked.hash !== skill.hash)
      return makeInvalidation(
        "planned",
        `Skill changed since plan confirmation: ${skill.name}.`,
        projectArg,
        state,
      );
  }
  const planPath = path.isAbsolute(state.planFile)
    ? state.planFile
    : path.resolve(root, state.planFile);
  let proposal: FactoryProposal;
  try {
    proposal = await buildProposal({
      projectRoot: root,
      planPath,
      sourceRoots: state.sourceRoots,
    });
  } catch (error) {
    return makeInvalidation(
      "planned",
      `Plan preview failed: ${errorMessage(error)}`,
      projectArg,
      state,
    );
  }
  if (!proposal.canInitialize || proposal.blockers.length)
    return makeInvalidation(
      "planned",
      `Plan is blocked: ${proposal.blockers.join("; ") || "proposal cannot initialize"}.`,
      projectArg,
      state,
    );
  if (
    proposal.proposalHash !== state.hashes.proposalHash ||
    proposal.planHash !== state.hashes.planHash
  )
    return makeInvalidation(
      "planned",
      `Plan changed since the approved proposal; current proposal hash is ${proposal.proposalHash}.`,
      projectArg,
      state,
    );
  const kernel = await readKernelState(root, state.name);
  if (!kernel)
    return makeInvalidation(
      "planned",
      `Creator state is missing for ${state.name}.`,
      projectArg,
      state,
    );
  if (kernel.confirmedProposal?.proposalHash !== state.hashes.proposalHash)
    return makeInvalidation(
      "planned",
      `Creator state does not match the approved proposal hash ${state.hashes.proposalHash ?? "(none)"}.`,
      projectArg,
      state,
    );
  if (
    PHASE_ORDER[state.phase] >= PHASE_ORDER.scaffolded &&
    kernel.generated &&
    kernel.authoring
  ) {
    let readinessBlockers: string[] = [];
    try {
      const readiness = await authoringReadiness(kernel);
      readinessBlockers = staleAuthoringBlocker(readiness.blockers);
    } catch (error) {
      readinessBlockers = [errorMessage(error)];
    }
    if (readinessBlockers.length) {
      const waived = readinessBlockers.find((blocker) =>
        /Assembled package changed outside/iu.test(blocker),
      );
      if (waived)
        return makeInvalidation("authored", waived, projectArg, state);
      const sourceDrift = readinessBlockers.find((blocker) =>
        /Source evidence drift/iu.test(blocker),
      );
      if (sourceDrift)
        return makeInvalidation("planned", sourceDrift, projectArg, state);
      return makeInvalidation(
        "initialized",
        readinessBlockers.join("; "),
        projectArg,
        state,
      );
    }
  }
  if (PHASE_ORDER[state.phase] >= PHASE_ORDER.evaluated && kernel.generated) {
    const packageRoot = path.isAbsolute(kernel.generated.packageRoot)
      ? kernel.generated.packageRoot
      : path.resolve(root, kernel.generated.packageRoot);
    let currentHash: string | null = null;
    try {
      currentHash = await hashDirectory(packageRoot);
    } catch {
      currentHash = null;
    }
    const resultPath = kernel.eval?.resultPath
      ? path.isAbsolute(kernel.eval.resultPath)
        ? kernel.eval.resultPath
        : path.resolve(root, kernel.eval.resultPath)
      : null;
    let reportHash: string | null = null;
    if (resultPath) {
      try {
        reportHash = sha256(await fs.readFile(resultPath));
      } catch {
        reportHash = null;
      }
    }
    if (
      !kernel.eval?.passed ||
      !currentHash ||
      kernel.eval.hash !== currentHash ||
      kernel.currentHash !== currentHash ||
      (state.hashes.evaluationReportHash &&
        reportHash !== state.hashes.evaluationReportHash)
    )
      return makeInvalidation(
        "assembled",
        `Evaluation evidence is stale or missing for the current package${
          currentHash ? ` (${currentHash})` : ""
        }.`,
        projectArg,
        state,
      );
  }
  if (PHASE_ORDER[state.phase] >= PHASE_ORDER.approved && kernel.generated) {
    const readiness = await authoringReadiness(kernel);
    const readinessView = reviewState(kernel, readiness);
    const currentHash = readinessView.hashes.package;
    const reviewValid =
      kernel.review?.decision === "approved" &&
      isHash(kernel.review.hash) &&
      kernel.review.hash === currentHash &&
      isHash(kernel.review.approvalHash) &&
      kernel.review.approvalHash === state.hashes.reviewHash &&
      isHash(kernel.review.readinessHash) &&
      kernel.review.readinessHash ===
        readinessView.hashes.publicationReadiness &&
      readinessView.state === "publishable";
    if (!reviewValid)
      return makeInvalidation(
        "evaluated",
        `Publication approval is missing or stale${
          readinessView.blockers.length
            ? `: ${readinessView.blockers.join("; ")}`
            : "."
        }`,
        projectArg,
        state,
      );
  }
  if (PHASE_ORDER[state.phase] >= PHASE_ORDER.published) {
    const publishedPath = kernel.published?.path
      ? path.isAbsolute(kernel.published.path)
        ? kernel.published.path
        : path.resolve(root, kernel.published.path)
      : null;
    let directoryHash: string | null = null;
    if (publishedPath) {
      try {
        directoryHash = await hashDirectory(publishedPath);
      } catch {
        directoryHash = null;
      }
    }
    if (
      !kernel.published ||
      kernel.published.hash !== state.hashes.publicationHash ||
      directoryHash !== state.hashes.publicationHash
    )
      return makeInvalidation(
        "approved",
        `Published package is missing or changed${
          state.hashes.publicationHash
            ? `; expected publication hash ${state.hashes.publicationHash}`
            : ""
        }.`,
        projectArg,
        state,
      );
  }
  return null;
}

function invalidationError(invalidation: Invalidation): Error {
  return new Error(invalidation.blockers.join("\n"));
}

async function ensurePathAvailable(
  root: string,
  state: CreateState,
  projectArg: string,
  minimumPhase: CreatePhase,
  nextHint: string,
): Promise<void> {
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) throw invalidationError(invalidation);
  if (!phaseAtLeast(state, minimumPhase))
    throw new Error(`This phase is not ready. ${nextHint}`);
}

function confirmationEntry(
  root: string,
  phase: string,
  digest: string,
  by?: string,
): CreateConfirmation {
  return {
    phase,
    at: new Date().toISOString(),
    by: by ?? resolveIdentity(root),
    digest,
  };
}

async function refreshCreatorHash(
  root: string,
  state: CreateState,
): Promise<void> {
  const value = await creatorStateHash(root, state.name);
  if (value) state.hashes.creatorStateHash = value;
}

function clearDownstream(
  state: CreateState,
  from:
    | "plan"
    | "scaffold"
    | "authoring"
    | "assemble"
    | "evaluate"
    | "approve"
    | "publish",
): void {
  const order = [
    "plan",
    "scaffold",
    "authoring",
    "assemble",
    "evaluate",
    "approve",
    "publish",
    "install",
  ];
  const start = order.indexOf(from);
  const keys = order.slice(start);
  if (keys.includes("plan")) {
    state.hashes = { ...state.hashes };
    for (const key of [
      "planHash",
      "proposalHash",
      "generatedPackageHash",
      "authoringSessionRevision",
      "assembledPackageHash",
      "evaluationReportHash",
      "reviewHash",
      "publicationHash",
      "installDigest",
    ] as const)
      delete state.hashes[key];
    delete state.hashes.creatorStateHash;
    state.records = {};
    state.install = undefined;
    const keep = state.results.start;
    state.results = keep === undefined ? {} : { start: keep };
    return;
  }
  if (keys.includes("scaffold")) {
    for (const key of [
      "generatedPackageHash",
      "assembledPackageHash",
      "evaluationReportHash",
      "reviewHash",
      "publicationHash",
      "installDigest",
    ] as const)
      delete state.hashes[key];
    state.hashes.authoringSessionRevision = null;
    state.records = {};
    state.install = undefined;
    for (const key of Object.keys(state.results))
      if (key !== "start" && key !== "planConfirm") delete state.results[key];
  }
  if (keys.includes("authoring")) {
    for (const key of [
      "assembledPackageHash",
      "evaluationReportHash",
      "reviewHash",
      "publicationHash",
      "installDigest",
    ] as const)
      delete state.hashes[key];
    state.install = undefined;
    for (const key of Object.keys(state.results))
      if (
        key.startsWith("assemble") ||
        key.startsWith("evaluate") ||
        key.startsWith("approve") ||
        key.startsWith("publish") ||
        key.startsWith("install")
      )
        delete state.results[key];
  }
  if (keys.includes("assemble")) {
    for (const key of [
      "assembledPackageHash",
      "evaluationReportHash",
      "reviewHash",
      "publicationHash",
      "installDigest",
    ] as const)
      delete state.hashes[key];
    state.install = undefined;
    for (const key of Object.keys(state.results))
      if (
        key.startsWith("evaluate") ||
        key.startsWith("approve") ||
        key.startsWith("publish") ||
        key.startsWith("install")
      )
        delete state.results[key];
  }
  if (keys.includes("evaluate")) {
    for (const key of [
      "evaluationReportHash",
      "reviewHash",
      "publicationHash",
      "installDigest",
    ] as const)
      delete state.hashes[key];
    state.install = undefined;
    for (const key of Object.keys(state.results))
      if (
        key.startsWith("approve") ||
        key.startsWith("publish") ||
        key.startsWith("install")
      )
        delete state.results[key];
  }
  if (keys.includes("approve")) {
    for (const key of [
      "reviewHash",
      "publicationHash",
      "installDigest",
    ] as const)
      delete state.hashes[key];
    state.install = undefined;
    for (const key of Object.keys(state.results))
      if (key.startsWith("publish") || key.startsWith("install"))
        delete state.results[key];
  }
  if (keys.includes("publish")) {
    delete state.hashes.publicationHash;
    delete state.hashes.installDigest;
    state.install = undefined;
    for (const key of Object.keys(state.results))
      if (key.startsWith("install")) delete state.results[key];
  }
}

function createCommandsFor(
  action:
    | "plan-confirm"
    | "scaffold"
    | "authoring"
    | "record"
    | "assemble"
    | "evaluate"
    | "approve"
    | "publish"
    | "install",
  projectArg: string,
  state: CreateState,
  extra: { lane?: string; host?: string; scope?: string } = {},
): CreateCommands {
  const project = projectFlag(projectArg);
  switch (action) {
    case "plan-confirm": {
      const preview = `badger create plan ${project} --file ${state.planFile}`;
      return {
        preview,
        confirm: `${preview} --proposal <proposalHash> --confirm`,
      };
    }
    case "scaffold": {
      const preview = `badger create scaffold ${project}`;
      return { preview, confirm: `${preview} --digest <digest> --confirm` };
    }
    case "authoring":
      return { preview: `badger create authoring ${project}`, confirm: null };
    case "record": {
      const output = createLaneOutputRelativePath(extra.lane ?? "<lane>");
      const preview = `badger create record ${project} --lane ${extra.lane ?? "<lane>"} --file ${output}`;
      return {
        preview,
        confirm: `${preview} --expected-revision <n> --digest <digest> --confirm`,
      };
    }
    case "assemble": {
      const preview = `badger create assemble ${project}`;
      return { preview, confirm: `${preview} --digest <digest> --confirm` };
    }
    case "evaluate":
      return { preview: `badger create evaluate ${project}`, confirm: null };
    case "approve": {
      const preview = `badger create approve ${project} --reviewer <id>`;
      return { preview, confirm: `${preview} --digest <digest> --confirm` };
    }
    case "publish": {
      const preview = `badger create publish ${project}`;
      return { preview, confirm: `${preview} --digest <digest> --confirm` };
    }
    case "install": {
      const preview = `badger create install ${project} --host ${extra.host ?? "<id>"} --scope ${extra.scope ?? "<project|user>"}`;
      return { preview, confirm: `${preview} --digest <digest> --confirm` };
    }
  }
}

async function planFileExists(
  root: string,
  state: CreateState,
): Promise<boolean> {
  try {
    const stats = await fs.stat(
      path.isAbsolute(state.planFile)
        ? state.planFile
        : path.resolve(root, state.planFile),
    );
    return stats.isFile();
  } catch {
    return false;
  }
}

async function buildNextInfo(
  root: string,
  state: CreateState,
  projectArg: string,
): Promise<CreateNextInfo> {
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) {
    return {
      phase: invalidation.phase,
      action: invalidation.action,
      promptPath: invalidation.promptPath,
      outputPath: invalidation.outputPath,
      blockers: invalidation.blockers,
      commands: invalidation.commands,
    };
  }
  if (state.phase === "started") {
    if (await planFileExists(root, state)) {
      const plan = phasePlan("planned", projectArg, state);
      const planPath = path.isAbsolute(state.planFile)
        ? state.planFile
        : path.resolve(root, state.planFile);
      let blockers: string[] = [];
      try {
        const proposal = await buildProposal({
          projectRoot: root,
          planPath,
          sourceRoots: state.sourceRoots,
        });
        blockers = [
          ...proposal.blockers,
          ...(proposal.canInitialize ? [] : ["Proposal cannot initialize"]),
        ];
      } catch (error) {
        blockers = [errorMessage(error)];
      }
      return {
        phase: "planned",
        action: plan.action,
        promptPath: plan.promptPath,
        outputPath: plan.outputPath,
        blockers,
        commands: plan.commands,
      };
    }
    const plan = phasePlan("started", projectArg, state);
    return {
      phase: "started",
      action: plan.action,
      promptPath: plan.promptPath,
      outputPath: plan.outputPath,
      blockers: [],
      commands: plan.commands,
    };
  }
  if (state.phase === "authoring") {
    const kernel = await readKernelState(root, state.name);
    if (!kernel)
      return {
        phase: "authoring",
        action: "authoring",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.authoring),
        outputPath: null,
        blockers: [`Creator state is missing for ${state.name}`],
        commands: createCommandsFor("authoring", projectArg, state),
      };
    const readiness = await authoringReadiness(kernel);
    if (
      readiness.nextLanes.length === 0 &&
      readiness.completedLanes.length === LANE_IDS.length &&
      readiness.state === "ready"
    ) {
      const plan = phasePlan("authored", projectArg, state);
      return {
        phase: "authored",
        action: plan.action,
        promptPath: plan.promptPath,
        outputPath: plan.outputPath,
        blockers: readiness.blockers,
        commands: plan.commands,
      };
    }
    const nextLane = readiness.nextLanes[0];
    if (!nextLane)
      return {
        phase: "authoring",
        action: "authoring",
        promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.authoring),
        outputPath: null,
        blockers: readiness.blockers,
        commands: createCommandsFor("authoring", projectArg, state),
      };
    const outputPath = createLaneOutputRelativePath(nextLane);
    const promptPath = createPromptRelativePath(
      LANE_PROMPT_FILES[nextLane] ?? CREATE_PROMPT_FILES.authoring,
    );
    return {
      phase: "authoring",
      action: "record",
      promptPath,
      outputPath,
      blockers: readiness.blockers,
      commands: createCommandsFor("record", projectArg, state, {
        lane: nextLane,
      }),
    };
  }
  if (state.phase === "assembled") {
    const stored = state.results.evaluate as
      { passed?: boolean; blockers?: string[] } | undefined;
    const plan = phasePlan("assembled", projectArg, state);
    return {
      phase: "assembled",
      action: plan.action,
      promptPath: plan.promptPath,
      outputPath: plan.outputPath,
      blockers: stored?.passed === false ? (stored.blockers ?? []) : [],
      commands: plan.commands,
    };
  }
  const phase = state.phase as CreatePhase;
  const plan = phasePlan(phase, projectArg, state);
  return {
    phase,
    action: plan.action,
    promptPath: plan.promptPath,
    outputPath: plan.outputPath,
    blockers: [],
    commands: plan.commands,
  };
}

export async function createStart(options: {
  project?: string;
  documents?: string[];
  skills?: string[];
  name?: string;
  locale?: string;
  sourceRoots?: string[];
}) {
  const projectArg = options.project ?? ".";
  const root = path.resolve(projectArg);
  const existing = await readCreateStateOptional(root);
  if (existing) {
    const stored = existing.results.start;
    if (stored) return stored;
    return {
      schemaVersion: 1,
      name: existing.name,
      locale: existing.locale,
      phase: existing.phase,
    };
  }
  const documentInputs = options.documents ?? [];
  if (!documentInputs.length)
    throw new Error(
      "badger create start requires at least one --document <file>",
    );
  await fs.mkdir(root, { recursive: true });
  await fs.mkdir(path.join(root, ".badger", "create", "prompts"), {
    recursive: true,
  });
  await fs.mkdir(path.join(root, "sources", "documents"), { recursive: true });
  const documents: CreateDocument[] = [];
  let firstDocumentContent = "";
  for (const [index, input] of documentInputs.entries()) {
    const sourcePath = await resolveInputPath(root, input);
    const bytes = await fs.readFile(sourcePath);
    const basename = path.basename(sourcePath);
    const relative = `sources/documents/${index + 1}-${basename}`;
    const destination = path.join(root, relative);
    await fs.mkdir(path.dirname(destination), { recursive: true });
    await fs.writeFile(destination, bytes);
    if (index === 0) firstDocumentContent = bytes.toString("utf8");
    documents.push({ path: relative, source: input, hash: sha256(bytes) });
  }
  const declaredSkills = (options.skills ?? []).map(parseSkillDeclaration);
  const sourceRoots = (options.sourceRoots ?? []).map((entry) =>
    path.isAbsolute(entry) ? path.resolve(entry) : path.resolve(root, entry),
  );
  let skills: CreateSkill[];
  if (declaredSkills.length) {
    skills = declaredSkills.map((declaration) => ({
      name: declaration.name,
      location: declaration.location,
      hash: null,
    }));
  } else {
    const firstDocument = documents[0]!;
    const title = documentTitle(
      firstDocumentContent,
      path.basename(documentInputs[0]!).replace(/\.[^.]+$/u, ""),
    );
    const skillName = skillSlug(title);
    const skillDirectory = path.join(root, "skills", skillName);
    await fs.mkdir(path.join(skillDirectory, "references"), {
      recursive: true,
    });
    await fs.writeFile(
      path.join(skillDirectory, "SKILL.md"),
      `---\nname: ${skillName}\ndescription: ${JSON.stringify(title)}\n---\n\n# ${title}\n\nScaffolded by \`badger create start\` from \`${firstDocument.path}\`. Edit this Skill during the plan phase; the source hash is recorded when the plan is confirmed.\n`,
      "utf8",
    );
    const referenceNames = new Set<string>();
    for (const [index, document] of documents.entries()) {
      const originalName =
        path.basename(document.source) || path.basename(document.path);
      let referenceName = originalName;
      if (referenceNames.has(referenceName))
        referenceName = `${index + 1}-${originalName}`;
      referenceNames.add(referenceName);
      await fs.copyFile(
        path.join(root, document.path),
        path.join(skillDirectory, "references", referenceName),
      );
    }
    skills = [
      {
        name: skillName,
        location: `skills/${skillName}`,
        hash: null,
      },
    ];
  }
  const locale = options.locale?.trim() || "en";
  const fallbackName = "badger-workflow";
  const state: CreateState = {
    schemaVersion: 1,
    name:
      options.name?.trim() ||
      workflowName(
        documentTitle(
          firstDocumentContent,
          path.basename(documentInputs[0]!).replace(/\.[^.]+$/u, ""),
        ),
        fallbackName,
      ),
    locale,
    phase: "started",
    planFile: CREATE_PLAN_PATH,
    documents,
    skills,
    sourceRoots,
    hashes: {},
    confirmations: [],
    results: {},
    records: {},
  };
  const checked = await checkCreateSkills(root, state);
  for (const skill of skills) {
    const result = checked.find((item) => item.name === skill.name);
    if (!result || result.status !== "available" || !result.hash)
      throw new Error(
        `Skill source check failed for ${skill.name}:\n${
          result?.blockers.join("\n") || result?.status || "missing"
        }`,
      );
    skill.hash = result.hash;
  }
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.plan);
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.init);
  const result = {
    schemaVersion: 1,
    name: state.name,
    locale: state.locale,
    phase: "started",
    action: "plan",
    promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.plan),
    outputPath: state.planFile,
    blockers: [],
    commands: { preview: null, confirm: null },
    documents: state.documents,
    skills: state.skills,
    hashes: state.hashes,
    confirmations: state.confirmations,
  };
  state.results.start = result;
  await writeCreateState(root, state);
  return result;
}

export async function createNext(options: BaseCreateOptions) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  return buildNextInfo(root, state, projectArg);
}

export async function createStatus(options: BaseCreateOptions) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  const next = await buildNextInfo(root, state, projectArg);
  return {
    schemaVersion: 1,
    name: state.name,
    locale: state.locale,
    planFile: state.planFile,
    phase: next.phase,
    action: next.action,
    promptPath: next.promptPath,
    outputPath: next.outputPath,
    blockers: next.blockers,
    commands: next.commands,
    documents: state.documents,
    skills: state.skills,
    hashes: state.hashes,
    confirmations: state.confirmations,
    revision: state.hashes.authoringSessionRevision ?? null,
    install: state.install ?? null,
  };
}

async function previewPlan(
  root: string,
  state: CreateState,
  projectArg: string,
  file: string,
) {
  const planPath = await resolveInputPath(root, file);
  const planFile = relativeProjectPath(root, planPath);
  const proposal = await buildProposal({
    projectRoot: root,
    planPath,
    sourceRoots: state.sourceRoots,
  });
  const commands = createCommandsFor("plan-confirm", projectArg, {
    ...state,
    planFile,
  });
  return {
    schemaVersion: 1,
    phase: "planned" as const,
    action: "initialize" as const,
    name: proposal.name,
    goal: proposal.goal,
    intent: proposal.intent,
    planHash: proposal.planHash,
    proposalHash: proposal.proposalHash,
    canInitialize: proposal.canInitialize,
    workflow: proposal.workflow,
    sources: proposal.candidates,
    diagnostics: {
      blockers: proposal.blockers,
      warnings: proposal.warnings,
    },
    blockers: proposal.blockers,
    warnings: proposal.warnings,
    planFile,
    commands,
  };
}

export async function createPlan(
  options: ConfirmCreateOptions & { file: string; proposal?: string },
) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  const preview = await previewPlan(root, state, projectArg, options.file);
  const confirmation = confirmationOf(options);
  const quoted =
    options.proposal?.trim() ||
    options.digest?.trim() ||
    (typeof options.confirm === "string" ? options.confirm.trim() : "");
  if (!confirmation.confirmed) return preview;
  if (!quoted)
    throw new Error(
      `Plan initialization requires --proposal <proposalHash> matching the preview plus --confirm; preview proposalHash is ${preview.proposalHash}`,
    );
  if (quoted.toLowerCase() !== preview.proposalHash)
    throw new Error(
      `Approved proposal hash does not match the current preview: expected ${preview.proposalHash}, received ${quoted}. Run the preview command and confirm the exact proposalHash.`,
    );
  if (!preview.canInitialize || preview.blockers.length)
    throw new Error(
      `The proposal cannot initialize:\n${preview.blockers.join("\n") || "Proposal blockers are present"}`,
    );
  const planPath = await resolveInputPath(root, options.file);
  const planFile = relativeProjectPath(root, planPath);
  const recomputedDocuments: CreateDocument[] = [];
  for (const document of state.documents) {
    const filePath = path.isAbsolute(document.path)
      ? document.path
      : path.resolve(root, document.path);
    const hash = sha256(await fs.readFile(filePath));
    recomputedDocuments.push({ ...document, hash });
  }
  const checked = await checkCreateSkills(root, state);
  const recomputedSkills: CreateSkill[] = state.skills.map((skill) => {
    const result = checked.find((item) => item.name === skill.name);
    if (!result || result.status !== "available" || !result.hash)
      throw new Error(
        `Skill source check failed for ${skill.name}:\n${
          result?.blockers.join("\n") || result?.status || "missing"
        }`,
      );
    return { ...skill, hash: result.hash };
  });
  const unchanged =
    state.hashes.proposalHash === preview.proposalHash &&
    state.hashes.planHash === preview.planHash &&
    state.planFile === planFile &&
    JSON.stringify(
      state.documents.map(({ path, hash }) => ({ path, hash })),
    ) ===
      JSON.stringify(
        recomputedDocuments.map(({ path, hash }) => ({ path, hash })),
      ) &&
    JSON.stringify(
      state.skills.map(({ name, location, hash }) => ({
        name,
        location,
        hash,
      })),
    ) ===
      JSON.stringify(
        recomputedSkills.map(({ name, location, hash }) => ({
          name,
          location,
          hash,
        })),
      ) &&
    state.hashes.creatorStateHash &&
    (await creatorStateHash(root, preview.name)) ===
      state.hashes.creatorStateHash &&
    phaseAtLeast(state, "initialized") &&
    state.results.planConfirm;
  if (unchanged) return state.results.planConfirm;
  const existingStateHash = await creatorStateHash(root, preview.name);
  let replaceStateHash: string | undefined;
  if (existingStateHash !== null) {
    if (state.hashes.creatorStateHash === existingStateHash) {
      replaceStateHash = existingStateHash;
    } else {
      throw new Error(
        `Creator state for ${preview.name} already exists with hash ${existingStateHash}. Replace it only through the existing CLI step:\n  badger init ${planFile} --project ${projectArg} --proposal ${preview.proposalHash} --replace-state ${existingStateHash} --confirm`,
      );
    }
  }
  await initializeState({
    projectRoot: root,
    planPath,
    proposalHash: preview.proposalHash,
    ...(replaceStateHash ? { replaceStateHash } : {}),
    confirmed: true,
    sourceRoots: state.sourceRoots,
  });
  const newCreatorHash = await creatorStateHash(root, preview.name);
  if (!newCreatorHash)
    throw new Error(`Creator state hash is missing for ${preview.name}`);
  state.name = preview.name;
  state.planFile = planFile;
  state.phase = "initialized";
  state.documents = recomputedDocuments;
  state.skills = recomputedSkills;
  clearDownstream(state, "plan");
  state.hashes.planHash = preview.planHash;
  state.hashes.proposalHash = preview.proposalHash;
  state.hashes.creatorStateHash = newCreatorHash;
  const entry = confirmationEntry(root, "planned", preview.proposalHash);
  state.confirmations.push(entry);
  const result = {
    schemaVersion: 1,
    phase: "initialized",
    action: "scaffold",
    name: preview.name,
    planHash: preview.planHash,
    proposalHash: preview.proposalHash,
    creatorStateHash: newCreatorHash,
    digest: preview.proposalHash,
    confirmation: entry,
    promptPath: createPromptRelativePath(CREATE_PROMPT_FILES.scaffold),
    outputPath: null,
    blockers: [],
    commands: createCommandsFor("scaffold", projectArg, state),
  };
  state.results.planConfirm = result;
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.scaffold);
  await writeCreateState(root, state);
  return result;
}

export async function createScaffold(options: ConfirmCreateOptions) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  const confirmation = confirmationOf(options);
  if (state.phase === "started")
    throw new Error(
      `Plan confirmation is required first. Preview: badger create plan --project ${projectArg} --file ${state.planFile}`,
    );
  const existing = state.results.scaffold;
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) throw invalidationError(invalidation);
  if (phaseAtLeast(state, "scaffolded") && existing) {
    const stored = existing as { digest?: string };
    if (confirmation.confirmed)
      requireDigest(options, stored.digest ?? "", "Scaffold");
    return existing;
  }
  if (state.phase !== "initialized")
    throw new Error(
      "Scaffold has already been generated; use the recorded create state for the later phases.",
    );
  const digest = state.hashes.proposalHash;
  if (!isHash(digest))
    throw new Error(
      "Approved proposal hash is missing; rerun plan confirmation",
    );
  const preview = {
    schemaVersion: 1,
    phase: "initialized",
    action: "scaffold",
    name: state.name,
    digest,
    proposalHash: state.hashes.proposalHash,
    blockers: [],
    commands: createCommandsFor("scaffold", projectArg, state),
  };
  if (!confirmation.confirmed) return preview;
  requireDigest(options, digest, "Scaffold");
  const {
    state: kernel,
    generated,
    proposal,
  } = await generateFromApprovedProposal({
    projectRoot: root,
    name: state.name,
    confirmed: true,
    sourceRoots: state.sourceRoots,
  });
  const currentCreatorHash = await creatorStateHash(root, state.name);
  const generatedPackageHash = generated.scaffoldHash ?? null;
  clearDownstream(state, "scaffold");
  state.phase = "scaffolded";
  state.hashes.proposalHash = proposal.proposalHash;
  state.hashes.planHash = proposal.planHash;
  if (currentCreatorHash) state.hashes.creatorStateHash = currentCreatorHash;
  state.hashes.generatedPackageHash = generatedPackageHash;
  state.hashes.authoringSessionRevision = kernel.authoring?.revision ?? 0;
  const entry = confirmationEntry(root, "scaffolded", digest);
  state.confirmations.push(entry);
  const result = {
    schemaVersion: 1,
    phase: "scaffolded",
    action: "authoring",
    name: state.name,
    digest,
    proposalHash: proposal.proposalHash,
    creatorStateHash: currentCreatorHash,
    generatedPackageHash,
    authoringSessionRevision: kernel.authoring?.revision ?? 0,
    confirmation: entry,
    blockers: [] as string[],
    commands: createCommandsFor("authoring", projectArg, state),
  };
  state.results.scaffold = result;
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.authoring);
  await writeCreateState(root, state);
  return result;
}

function authoringLanesInOrder(plan: AuthoringPlan): AuthoringLaneId[] {
  const ordered: AuthoringLaneId[] = [];
  for (const lane of [
    ...plan.dag.wave1,
    ...plan.dag.wave2,
    ...plan.dag.barrier,
  ]) {
    if (!ordered.includes(lane)) ordered.push(lane);
  }
  for (const lane of plan.lanes)
    if (!ordered.includes(lane.id)) ordered.push(lane.id);
  return ordered;
}

export async function createAuthoring(options: BaseCreateOptions) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  await ensurePathAvailable(
    root,
    state,
    projectArg,
    "scaffolded",
    `Run badger create next --project ${projectArg} --json for the next step.`,
  );
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) throw invalidationError(invalidation);
  const kernel = await readState(root, state.name);
  const plan = await readAuthoringPlan(kernel);
  const readiness = await authoringReadiness(kernel);
  const laneOrder = authoringLanesInOrder(plan);
  const promptContext: PromptContext = { projectArg, root, state };
  const lanes = [];
  for (const laneId of laneOrder) {
    const definition = plan.lanes.find((lane) => lane.id === laneId);
    if (!definition) continue;
    const promptFile = LANE_PROMPT_FILES[laneId];
    if (!promptFile)
      throw new Error(`No prompt template for authoring lane: ${laneId}`);
    const outputPath = createLaneOutputRelativePath(laneId);
    const revision = kernel.authoring?.revision ?? readiness.recovery.revision;
    await writePrompt(
      root,
      promptFile,
      renderLanePrompt(promptContext, {
        lane: laneId,
        promptFile,
        outputPath,
        dependencies: [...definition.dependencies],
        claims: [...definition.claims, ...definition.derivedClaims],
        contentLeaves: [...definition.contentLeaves],
        brief: definition.brief,
        authoringPlanPath: relativeProjectPath(
          root,
          kernel.authoring?.planPath
            ? path.isAbsolute(kernel.authoring.planPath)
              ? kernel.authoring.planPath
              : path.resolve(root, kernel.authoring.planPath)
            : path.resolve(root, `.badger/authoring/${state.name}/plan.json`),
        ),
        revision,
      }),
    );
    lanes.push({
      id: laneId,
      dependencies: [...definition.dependencies],
      promptPath: createPromptRelativePath(promptFile),
      outputPath,
      status: readiness.lanes[laneId]?.status ?? "PENDING",
      complete: readiness.completedLanes.includes(laneId),
      executable: readiness.lanes[laneId]?.executable ?? false,
    });
  }
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.assemble);
  const complete =
    readiness.nextLanes.length === 0 &&
    readiness.completedLanes.length === laneOrder.length &&
    readiness.state === "ready";
  if (phaseAtLeast(state, "scaffolded") && !phaseAtLeast(state, "authored"))
    state.phase = complete ? "authored" : "authoring";
  await refreshCreatorHash(root, state);
  state.hashes.authoringSessionRevision =
    kernel.authoring?.revision ?? readiness.recovery.revision;
  const result = {
    schemaVersion: 1,
    name: state.name,
    phase: state.phase,
    action: complete ? "assemble" : "authoring",
    revision: kernel.authoring?.revision ?? readiness.recovery.revision,
    lanes,
    blockers: readiness.blockers,
    warnings: readiness.warnings,
  };
  state.results.authoring = result;
  await writeCreateState(root, state);
  return result;
}

function isLaneId(value: string): value is AuthoringLaneId {
  return (LANE_IDS as readonly string[]).includes(value);
}

function lanePromptFor(lane: string): string {
  return LANE_PROMPT_FILES[lane] ?? CREATE_PROMPT_FILES.authoring;
}

export async function createRecord(
  options: ConfirmCreateOptions & {
    lane: string;
    file: string;
    expectedRevision?: string;
  },
) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  if (!isLaneId(options.lane))
    throw new Error(`Unknown authoring lane: ${options.lane}`);
  const lane = options.lane;
  await ensurePathAvailable(
    root,
    state,
    projectArg,
    "authoring",
    `Run badger create authoring --project ${projectArg} --json first.`,
  );
  const filePath = await resolveInputPath(root, options.file);
  const fileRelative = relativeProjectPath(root, filePath);
  const bytes = await fs.readFile(filePath);
  const fileHash = sha256(bytes);
  let parsedRecord: unknown;
  try {
    parsedRecord = JSON.parse(bytes.toString("utf8"));
  } catch (error) {
    throw new Error(
      `Authoring lane output is not valid JSON: ${errorMessage(error)}`,
    );
  }
  const kernel = await readState(root, state.name);
  const readiness = await authoringReadiness(kernel);
  const revision = kernel.authoring?.revision ?? readiness.recovery.revision;
  const confirmation = confirmationOf(options);
  const recorded = state.records[lane];
  const expectedRevisionValue =
    options.expectedRevision === undefined
      ? undefined
      : Number(options.expectedRevision);
  const commands = createCommandsFor("record", projectArg, state, { lane });
  const preview = {
    schemaVersion: 1,
    phase: state.phase,
    action: "record",
    lane,
    file: fileRelative,
    expectedRevision: revision,
    revision,
    digest: fileHash,
    blockers: readiness.blockers,
    warnings: readiness.warnings,
    commands,
  };
  if (
    recorded &&
    recorded.fileHash === fileHash &&
    (expectedRevisionValue === undefined ||
      expectedRevisionValue === recorded.expectedRevision) &&
    readiness.completedLanes.includes(lane)
  ) {
    if (confirmation.confirmed)
      requireDigest(options, fileHash, "Authoring record");
    return recorded.result;
  }
  if (!confirmation.confirmed) return preview;
  requireDigest(options, fileHash, "Authoring record");
  if (
    expectedRevisionValue === undefined ||
    !Number.isInteger(expectedRevisionValue) ||
    expectedRevisionValue < 0
  )
    throw new Error(
      `Authoring record confirmation requires --expected-revision <n>; the preview expects ${revision}`,
    );
  if (expectedRevisionValue !== revision)
    throw new Error(
      `Authoring record expected revision mismatch: expected ${revision}, received ${expectedRevisionValue}. Run the preview command again.`,
    );
  const record = await authoringSessionGateway().record({
    state: kernel,
    lane,
    record: parsedRecord,
    expectedRevision: revision,
    confirmed: true,
  });
  const updatedKernel = await readState(root, state.name);
  const updatedReadiness = await authoringReadiness(updatedKernel);
  const updatedRevision =
    updatedKernel.authoring?.revision ?? record.revision ?? revision + 1;
  const completed = updatedReadiness.completedLanes;
  for (const key of Object.keys(state.records))
    if (!completed.includes(key as AuthoringLaneId)) delete state.records[key];
  clearDownstream(state, "authoring");
  await refreshCreatorHash(root, state);
  state.hashes.authoringSessionRevision = updatedRevision;
  const complete =
    updatedReadiness.nextLanes.length === 0 &&
    completed.length === LANE_IDS.length &&
    updatedReadiness.state === "ready";
  state.phase = complete ? "authored" : "authoring";
  const entry = confirmationEntry(root, "authoring", fileHash);
  state.confirmations.push(entry);
  const result = {
    schemaVersion: 1,
    phase: state.phase,
    action: complete ? "assemble" : "record",
    lane,
    file: fileRelative,
    expectedRevision: revision,
    revision: updatedRevision,
    digest: fileHash,
    authoredMaterialHash: updatedKernel.authoring?.authoredMaterialHash ?? null,
    blockers: updatedReadiness.blockers,
    warnings: updatedReadiness.warnings,
    commands: createCommandsFor("record", projectArg, state, { lane }),
  };
  state.records[lane] = {
    lane,
    file: fileRelative,
    fileHash,
    expectedRevision: revision,
    revision: updatedRevision,
    result,
  };
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.assemble);
  await writeCreateState(root, state);
  return result;
}

export async function createAssemble(options: ConfirmCreateOptions) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  const confirmation = confirmationOf(options);
  if (state.phase === "started" || state.phase === "initialized")
    throw new Error(
      `Complete the earlier phases first. Run badger create next --project ${projectArg} --json.`,
    );
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) throw invalidationError(invalidation);
  if (phaseAtLeast(state, "assembled") && state.results.assemble) {
    const stored = state.results.assemble as { digest?: string };
    if (confirmation.confirmed)
      requireDigest(options, stored.digest ?? "", "Assembly");
    return state.results.assemble;
  }
  if (state.phase === "scaffolded" || state.phase === "authoring")
    throw new Error(
      `All authoring lanes must be recorded before assembly. Run badger create next --project ${projectArg} --json.`,
    );
  const kernel = await readState(root, state.name);
  const readiness = await authoringReadiness(kernel);
  const digest = kernel.authoring?.authoredMaterialHash;
  if (!isHash(digest) || readiness.state !== "ready")
    throw new Error(
      `Authoring is not ready for assembly:\n${readiness.blockers.join("\n") || "authored material hash is missing"}`,
    );
  const preview = {
    schemaVersion: 1,
    phase: "authored",
    action: "assemble",
    name: state.name,
    digest,
    blockers: readiness.blockers,
    commands: createCommandsFor("assemble", projectArg, state),
  };
  if (!confirmation.confirmed) return preview;
  requireDigest(options, digest, "Assembly");
  const assembled = await authoringSessionGateway().assemble(kernel, true, {
    sourceRoots: state.sourceRoots,
  });
  const assembledPackageHash =
    assembled.authoring?.assembledPackageHash ??
    (await hashDirectory(assembled.generated!.packageRoot));
  const currentCreatorHash = await creatorStateHash(root, state.name);
  clearDownstream(state, "assemble");
  state.phase = "assembled";
  if (currentCreatorHash) state.hashes.creatorStateHash = currentCreatorHash;
  state.hashes.assembledPackageHash = assembledPackageHash;
  if (assembled.authoring)
    state.hashes.authoringSessionRevision = assembled.authoring.revision;
  const entry = confirmationEntry(root, "assembled", digest);
  state.confirmations.push(entry);
  const result = {
    schemaVersion: 1,
    phase: "assembled",
    action: "evaluate",
    name: state.name,
    digest,
    assembledPackageHash,
    authoringSessionRevision: assembled.authoring?.revision ?? null,
    authoringStatus: assembled.authoring?.status ?? null,
    packageRoot: relativeProjectPath(root, assembled.generated!.packageRoot),
    confirmation: entry,
    blockers: [],
    commands: createCommandsFor("evaluate", projectArg, state),
  };
  state.results.assemble = result;
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.evaluate);
  await writeCreateState(root, state);
  return result;
}

export async function createEvaluate(options: BaseCreateOptions) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  if (state.phase === "started" || state.phase === "initialized")
    throw new Error(
      `Complete the earlier phases first. Run badger create next --project ${projectArg} --json.`,
    );
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) throw invalidationError(invalidation);
  if (
    phaseAtLeast(state, "evaluated") &&
    state.results.evaluate &&
    (state.results.evaluate as { passed?: boolean }).passed === true
  )
    return state.results.evaluate;
  if (!phaseAtLeast(state, "assembled"))
    throw new Error(
      `Assemble the authored package before evaluation. Run badger create next --project ${projectArg} --json.`,
    );
  const kernel = await readState(root, state.name);
  const report = await evaluatePackage(kernel);
  const updatedKernel = await readState(root, state.name);
  const reportPath = updatedKernel.eval?.resultPath
    ? path.isAbsolute(updatedKernel.eval.resultPath)
      ? updatedKernel.eval.resultPath
      : path.resolve(root, updatedKernel.eval.resultPath)
    : path.resolve(root, ".badger", "eval", `${state.name}.json`);
  const evaluationReportHash = sha256(await fs.readFile(reportPath));
  const readinessResult = await authoringReadiness(updatedKernel);
  const readiness = reviewState(updatedKernel, readinessResult);
  clearDownstream(state, "evaluate");
  state.phase = report.passed ? "evaluated" : "assembled";
  await refreshCreatorHash(root, state);
  state.hashes.evaluationReportHash = evaluationReportHash;
  if (report.passed) state.hashes.generatedPackageHash = report.hash;
  const blockers = report.checks
    .filter((check) => !check.passed)
    .map((check) => `${check.id}: ${check.detail}`);
  const result = {
    schemaVersion: 1,
    phase: state.phase,
    action: report.passed ? "approve" : "evaluate",
    name: state.name,
    passed: report.passed,
    hash: report.hash,
    evaluationReportHash,
    reportPath: relativeProjectPath(root, reportPath),
    checks: report.checks,
    blockers: report.passed ? [] : blockers,
    readiness: {
      state: readiness.state,
      blockers: readiness.blockers,
      warnings: readiness.warnings,
      hashes: readiness.hashes,
    },
  };
  state.results.evaluate = result;
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.approve);
  await writeCreateState(root, state);
  return result;
}

export async function createApprove(
  options: ConfirmCreateOptions & { reviewer?: string },
) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  if (options.reviewer !== undefined && !options.reviewer.trim())
    throw new Error("A reviewer identity is required");
  const reviewer = resolveIdentity(root, options.reviewer);
  if (state.phase === "started" || state.phase === "initialized")
    throw new Error(
      `Complete the earlier phases first. Run badger create next --project ${projectArg} --json.`,
    );
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) throw invalidationError(invalidation);
  const confirmation = confirmationOf(options);
  const stored = state.results.approve as
    { reviewer?: string; digest?: string; reviewHash?: string } | undefined;
  if (phaseAtLeast(state, "approved") && stored) {
    if (
      stored.reviewer === reviewer &&
      (confirmation.confirmed
        ? (requireDigest(options, stored.digest ?? "", "Approval"), true)
        : true)
    )
      return stored;
    if (!confirmation.confirmed)
      return {
        schemaVersion: 1,
        phase: state.phase,
        action: "publish",
        name: state.name,
        reviewer,
        digest: stored.digest ?? null,
        blockers: [],
        commands: createCommandsFor("publish", projectArg, state),
      };
  }
  if (!phaseAtLeast(state, "evaluated"))
    throw new Error(
      `Evaluate the assembled package before approval. Run badger create next --project ${projectArg} --json.`,
    );
  const kernel = await readState(root, state.name);
  const authoring = await authoringReadiness(kernel);
  const readiness = reviewState(kernel, authoring);
  const digest = readiness.hashes.publicationReadiness;
  const commands = createCommandsFor("approve", projectArg, state);
  const preview = {
    schemaVersion: 1,
    phase: state.phase,
    action: "approve",
    name: state.name,
    reviewer,
    digest,
    readiness: readiness.state,
    blockers: readiness.blockers,
    warnings: readiness.warnings,
    commands,
  };
  if (!confirmation.confirmed) return preview;
  if (!isHash(digest))
    throw new Error(
      `Approval readiness is incomplete:\n${readiness.blockers.join("\n") || "Publication readiness evidence is missing"}`,
    );
  requireDigest(options, digest, "Approval");
  let approved: CreatorState;
  try {
    approved = await approveReview({
      state: kernel,
      reviewer,
      approve: true,
    });
  } catch (error) {
    const message = errorMessage(error);
    if (
      /Publication reviewer must differ from the authoring reviewer/iu.test(
        message,
      )
    )
      throw new Error(
        `${message}\nThe kernel requires an independent publication reviewer. Use the existing CLI steps:\n  badger review ${state.name} --project ${projectArg} --json\n  badger approve ${state.name} --project ${projectArg} --reviewer <independent-reviewer> --confirm`,
      );
    throw error;
  }
  const reviewHash =
    approved.review?.approvalHash ??
    approved.review?.readinessHash ??
    approved.review?.hash;
  const currentCreatorHash = await creatorStateHash(root, state.name);
  clearDownstream(state, "approve");
  state.phase = "approved";
  if (currentCreatorHash) state.hashes.creatorStateHash = currentCreatorHash;
  state.hashes.reviewHash = reviewHash ?? null;
  const entry = confirmationEntry(root, "approved", digest, reviewer);
  state.confirmations.push(entry);
  const result = {
    schemaVersion: 1,
    phase: "approved",
    action: "publish",
    name: state.name,
    reviewer,
    digest,
    reviewHash: reviewHash ?? null,
    readinessHash: approved.review?.readinessHash ?? null,
    approvalHash: approved.review?.approvalHash ?? null,
    packageHash: approved.review?.hash ?? null,
    confirmation: entry,
    blockers: [],
    commands: createCommandsFor("publish", projectArg, state),
  };
  state.results.approve = result;
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.publish);
  await writeCreateState(root, state);
  return result;
}

export async function createPublish(options: ConfirmCreateOptions) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  if (state.phase === "started" || state.phase === "initialized")
    throw new Error(
      `Complete the earlier phases first. Run badger create next --project ${projectArg} --json.`,
    );
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) throw invalidationError(invalidation);
  const confirmation = confirmationOf(options);
  if (phaseAtLeast(state, "published") && state.results.publish) {
    const stored = state.results.publish as { digest?: string };
    if (confirmation.confirmed)
      requireDigest(options, stored.digest ?? "", "Publication");
    return state.results.publish;
  }
  if (!phaseAtLeast(state, "approved"))
    throw new Error(
      `Approve the evaluated package before publication. Run badger create next --project ${projectArg} --json.`,
    );
  const kernel = await readState(root, state.name);
  const authoring = await authoringReadiness(kernel);
  const readiness = reviewState(kernel, authoring);
  const digest = readiness.hashes.package ?? kernel.review?.hash ?? null;
  const commands = createCommandsFor("publish", projectArg, state);
  const preview = {
    schemaVersion: 1,
    phase: state.phase,
    action: "publish",
    name: state.name,
    digest,
    readiness: readiness.state,
    blockers: readiness.blockers,
    warnings: readiness.warnings,
    commands,
  };
  if (!confirmation.confirmed) return preview;
  if (!isHash(digest))
    throw new Error(
      `Publication is not ready:\n${readiness.blockers.join("\n") || "Approved package hash is missing"}`,
    );
  requireDigest(options, digest, "Publication");
  const published = await publishState(kernel, true);
  const publicationHash = published.published?.hash;
  if (!isHash(publicationHash))
    throw new Error("Published package hash is missing");
  const currentCreatorHash = await creatorStateHash(root, state.name);
  clearDownstream(state, "publish");
  state.phase = "published";
  if (currentCreatorHash) state.hashes.creatorStateHash = currentCreatorHash;
  state.hashes.publicationHash = publicationHash;
  const entry = confirmationEntry(root, "published", digest);
  state.confirmations.push(entry);
  const result = {
    schemaVersion: 1,
    phase: "published",
    action: "install",
    name: state.name,
    digest,
    publicationHash,
    path: published.published?.path
      ? relativeProjectPath(root, published.published.path)
      : null,
    confirmation: entry,
    blockers: [],
    commands: createCommandsFor("install", projectArg, state),
  };
  state.results.publish = result;
  await writePromptFor(root, state, projectArg, CREATE_PROMPT_FILES.install);
  await writeCreateState(root, state);
  return result;
}

interface HostsPreview {
  digest: string;
  packageDirectory: string;
  configuration: string;
  operations: unknown[];
  publication: unknown;
}

interface HostsPlan {
  format: "badger-host-plan-v1";
  input: unknown;
  preview: HostsPreview;
}

interface HostsModule {
  previewInstall(input: unknown): Promise<HostsPlan>;
  commitHostPlan(
    plan: HostsPlan,
    confirmation: { confirmed: boolean; digest: string },
  ): Promise<{
    packageDirectory: string;
    packageHash: string;
    action: "install" | "uninstall";
    reusesExistingMcp?: true;
  }>;
}

async function loadHosts(): Promise<HostsModule> {
  const specifier = "@realityjunky/badger-hosts";
  try {
    return (await import(specifier)) as HostsModule;
  } catch (error) {
    throw new Error(
      `Unable to load @realityjunky/badger-hosts: ${errorMessage(error)}. Run "npm run build" first.`,
    );
  }
}

export async function createInstall(
  options: ConfirmCreateOptions & {
    host: string;
    scope: string;
    url?: string;
    home?: string;
  },
) {
  const projectArg = projectArgOf(options);
  const root = path.resolve(projectArg);
  const state = await readCreateState(root);
  if (!(INSTALL_HOSTS as readonly string[]).includes(options.host))
    throw new Error(
      `Select a supported Agent host: ${INSTALL_HOSTS.join(", ")}`,
    );
  if (!(INSTALL_SCOPES as readonly string[]).includes(options.scope))
    throw new Error(`Select project or user install scope`);
  const host = options.host as (typeof INSTALL_HOSTS)[number];
  const scope = options.scope as (typeof INSTALL_SCOPES)[number];
  if (state.phase === "started" || state.phase === "initialized")
    throw new Error(
      `Complete the earlier phases first. Run badger create next --project ${projectArg} --json.`,
    );
  const invalidation = await assessInvalidation(root, state, projectArg);
  if (invalidation) throw invalidationError(invalidation);
  const confirmation = confirmationOf(options);
  const resultKey = `install:${host}:${scope}`;
  const stored = state.results[resultKey] as
    { digest?: string; [key: string]: unknown } | undefined;
  if (
    phaseAtLeast(state, "installed") &&
    stored &&
    state.install?.host === host &&
    state.install?.scope === scope
  ) {
    if (confirmation.confirmed)
      requireDigest(options, stored.digest ?? "", "Install");
    return stored;
  }
  if (!phaseAtLeast(state, "published"))
    throw new Error(
      `Publish the approved package before installing. Run badger create next --project ${projectArg} --json.`,
    );
  const kernel = await readState(root, state.name);
  if (!kernel.published || !kernel.generated?.inventory)
    throw new Error("Published package evidence is missing");
  const publishedPath = path.isAbsolute(kernel.published.path)
    ? kernel.published.path
    : path.resolve(root, kernel.published.path);
  const snapshot = await createPackageSnapshot(
    publishedPath,
    kernel.generated.inventory,
  );
  if (
    snapshot.packageHash !== kernel.published.hash ||
    snapshot.packageHash !== state.hashes.publicationHash
  )
    throw new Error(
      "Published package snapshot does not match the recorded publication hash",
    );
  const hosts = await loadHosts();
  const deploymentUrl =
    options.url?.trim() ||
    process.env.BADGER_URL?.trim() ||
    "http://127.0.0.1:8787";
  const homeRoot = options.home ? path.resolve(options.home) : os.homedir();
  const publicationId = `${state.name}-${snapshot.packageHash.slice(0, 12)}`;
  const plan = await hosts.previewInstall({
    deploymentUrl,
    target: { host, scope, projectRoot: root, homeRoot },
    publication: {
      workflowId: kernel.name,
      publicationId,
      packageHash: snapshot.packageHash,
    },
    snapshot,
  });
  const digest = plan.preview.digest;
  const commands = createCommandsFor("install", projectArg, state, {
    host,
    scope,
  });
  const preview = {
    schemaVersion: 1,
    phase: state.phase,
    action: "install",
    name: state.name,
    host,
    scope,
    digest,
    packageDirectory: relativeProjectPath(root, plan.preview.packageDirectory),
    configuration: plan.preview.configuration
      ? relativeProjectPath(root, plan.preview.configuration)
      : null,
    operations: plan.preview.operations,
    blockers: [],
    commands,
  };
  if (!confirmation.confirmed) return preview;
  requireDigest(options, digest, "Install");
  const committed = await hosts.commitHostPlan(plan, {
    confirmed: true,
    digest,
  });
  const entry = confirmationEntry(root, "installed", digest);
  state.phase = "installed";
  state.confirmations.push(entry);
  state.hashes.installDigest = digest;
  await refreshCreatorHash(root, state);
  const result = {
    schemaVersion: 1,
    phase: "installed",
    action: "done",
    name: state.name,
    host,
    scope,
    digest,
    packageDirectory: relativeProjectPath(root, committed.packageDirectory),
    packageHash: committed.packageHash,
    ...(committed.reusesExistingMcp ? { reusesExistingMcp: true } : {}),
    confirmation: entry,
    blockers: [],
    commands: { preview: null, confirm: null },
  };
  state.install = {
    host,
    scope,
    digest,
    at: entry.at,
    result,
  };
  state.results[resultKey] = result;
  await writeCreateState(root, state);
  return result;
}
