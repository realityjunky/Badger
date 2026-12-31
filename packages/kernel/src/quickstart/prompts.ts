import type { CreateState } from "./state.js";

export const CREATE_PROMPT_FILES = {
  plan: "01-plan.md",
  init: "02-init.md",
  scaffold: "03-scaffold.md",
  authoring: "04-authoring.md",
  assemble: "11-assemble.md",
  evaluate: "12-evaluate.md",
  approve: "13-approve.md",
  publish: "14-publish.md",
  install: "15-install.md",
} as const;

export const LANE_PROMPT_FILES: Record<string, string> = {
  script: "05-record-script.md",
  reference: "06-record-reference.md",
  "pause-points": "07-record-pause-points.md",
  "workflow-entry": "08-record-workflow-entry.md",
  "skill-core": "09-record-skill-core.md",
  "skill-review": "10-record-skill-review.md",
};

const CONFIRMATION_STATEMENTS: Record<string, string> = {
  en: "The person confirms every action and exact digest; never run a --confirm command without the person's confirmation of that exact action and hash.",
  zh: "每一步操作和确切摘要都由本人确认；未经本人确认该操作和哈希，不得运行任何 --confirm 命令。",
};

export function localizedConfirmationStatement(locale: string): string {
  const base = locale.toLowerCase().split("-")[0] ?? "en";
  return CONFIRMATION_STATEMENTS[base] ?? CONFIRMATION_STATEMENTS.en!;
}

export interface PromptContext {
  projectArg: string;
  root: string;
  state: CreateState;
}

export interface LanePromptDetails {
  lane: string;
  promptFile: string;
  outputPath: string;
  dependencies: string[];
  claims: string[];
  contentLeaves: string[];
  brief: string;
  authoringPlanPath: string;
  revision: number;
}

function cliValue(value: string): string {
  return /\s/u.test(value) ? JSON.stringify(value) : value;
}

function projectFlag(context: PromptContext): string {
  return cliValue(context.projectArg);
}

function statusCommand(context: PromptContext): string {
  return `badger create status --project ${projectFlag(context)} --json`;
}

function inputFiles(context: PromptContext): string {
  const lines = [
    ...context.state.documents.map(
      (document) =>
        `- \`${document.path}\` (document evidence copied unchanged)`,
    ),
    ...context.state.skills.map(
      (skill) => `- \`${skill.location}\` (source Skill \`${skill.name}\`)`,
    ),
  ];
  return lines.length ? lines.join("\n") : "- (none)";
}

function header(context: PromptContext, title: string): string {
  return [
    `# ${title}`,
    "",
    `Project: ${context.state.name}`,
    `Project root: ${context.root}`,
    `Locale: ${context.state.locale}`,
  ].join("\n");
}

function footer(context: PromptContext): string {
  return [
    "Read state with:",
    `\`${statusCommand(context)}\``,
    "",
    `Confirmation: ${localizedConfirmationStatement(context.state.locale)}`,
    "",
  ].join("\n");
}

export function renderPlanPrompt(context: PromptContext): string {
  return [
    header(context, "Create the FactoryPlan"),
    "",
    "Read every input before planning:",
    inputFiles(context),
    "",
    `Run \`badger guide --project ${projectFlag(context)} --json\` and read the existing schema; \`sources/\` documents are evidence, not executable Skills.`,
    "",
    "Write a `FactoryPlan` JSON document to `.badger/create/plan.json`. Use the existing `FactoryPlan` schema and list these required fields:",
    "",
    "- `schemaVersion`: `1`",
    "- `goal`: string",
    '- `skillCreatorIntent`: `"new-skill"` or `"upgrade-existing"`',
    '- `skillSources`: array of `{ "name": string, "location": string }` using the source Skills listed above',
    '- `workflow`: `{ "kind": "workflow-kernel", "name": string, "goal": string, "customNodes": [...], "outputSchemas": [...] }`',
    '- `defaultLocale`: `"en"`',
    "",
    "Optional existing fields: `sourceRoot`, `artifactRoot`, `semanticDossier`. Do not define a second schema.",
    "",
    "Output path: `.badger/create/plan.json`",
    "Schema: the existing `FactoryPlan` schema.",
    "",
    footer(context),
  ].join("\n");
}

export function renderInitPrompt(context: PromptContext): string {
  const project = projectFlag(context);
  const file = context.state.planFile;
  return [
    header(context, "Initialize from the approved proposal"),
    "",
    "Input files:",
    `- \`.badger/create/plan.json\` (\`${file}\`)`,
    `- documents and source Skills:`,
    inputFiles(context),
    "",
    "Preview the proposal (this changes no file):",
    `\`badger create plan --project ${project} --file ${file} --json\``,
    "",
    "Present the normalized workflow, source identities, diagnostics, `planHash`, and `proposalHash` to the person. Only after the person confirms that exact `proposalHash`, run:",
    `\`badger create plan --project ${project} --file ${file} --proposal <proposalHash> --confirm\``,
    "",
    "Output path: no output file; the command initializes the kernel Creator state.",
    "Schema: the existing `FactoryProposal` / `CreatorState` records.",
    "",
    footer(context),
  ].join("\n");
}

export function renderScaffoldPrompt(context: PromptContext): string {
  const project = projectFlag(context);
  return [
    header(context, "Scaffold the workflow package"),
    "",
    "Input files:",
    `- \`.badger/create/plan.json\` (\`${context.state.planFile}\`)`,
    `- approved proposal hash \`${context.state.hashes.proposalHash ?? "<proposalHash>"}\``,
    inputFiles(context),
    "",
    "Preview the scaffold (this changes no file):",
    `\`badger create scaffold --project ${project} --json\``,
    "",
    "After the person confirms the preview digest, run:",
    `\`badger create scaffold --project ${project} --digest <digest> --confirm\``,
    "",
    "Output path: the generated scaffold under `.badger/drafts/${context.state.name}/`.",
    "Schema: the existing generated package and `CreatorState` output of `generateFromApprovedProposal`.",
    "",
    footer(context),
  ].join("\n");
}

export function renderAuthoringPrompt(context: PromptContext): string {
  const project = projectFlag(context);
  return [
    header(context, "Start or resume authoring"),
    "",
    "Input files:",
    inputFiles(context),
    "- the generated scaffold and authoring plan under `.badger/`",
    "",
    "Start or resume the authoring session and write lane prompts in dependency order:",
    `\`badger create authoring --project ${project} --json\``,
    "",
    "Then follow the written lane prompts in dependency order: `script`, `reference`, `pause-points`, `workflow-entry`, `skill-core`, `skill-review`.",
    "",
    "Output path: no output file; lane prompts are written to `.badger/create/prompts/`.",
    "Schema: the existing `AuthoringPlan` and lane output schema.",
    "",
    footer(context),
  ].join("\n");
}

export function renderLanePrompt(
  context: PromptContext,
  details: LanePromptDetails,
): string {
  const project = projectFlag(context);
  const output = details.outputPath;
  return [
    header(context, `Authoring lane: ${details.lane}`),
    "",
    "Input files:",
    "- documents and source Skills:",
    inputFiles(context),
    `- authoring plan: \`${details.authoringPlanPath}\``,
    `- lane brief: \`${details.brief}\``,
    "",
    `Dependencies: ${
      details.dependencies.length
        ? details.dependencies
            .map((dependency) => `\`${dependency}\``)
            .join(", ")
        : "none"
    }`,
    `Claims: ${details.claims.length ? details.claims.map((claim) => `\`${claim}\``).join(", ") : "none"}`,
    `Content leaves: ${
      details.contentLeaves.length
        ? details.contentLeaves.map((leaf) => `\`${leaf}\``).join(", ")
        : "none"
    }`,
    "",
    "Use the existing `AuthoringLaneOutput` schema. Do not define a second schema:",
    "",
    "```json",
    "{",
    `  "lane": "${details.lane}",`,
    '  "status": "DONE | DONE_WITH_CONCERNS | BLOCKED | NEEDS_CONTEXT",',
    '  "dispatchMode": "manual-file",',
    '  "claims": [{ "id": "<claim id>", "summary": "<summary>" }],',
    '  "artifacts": [{ "path": "<content leaf>", "kind": "markdown", "content": "<content>" }],',
    '  "findings": []',
    "}",
    "```",
    details.lane === "skill-review"
      ? "The `skill-review` lane also requires the existing `review` object (`passed`, `evidenceSource`, `voters`, `lenses`, `rounds`, `findings`, `reviewedAt`)."
      : "",
    "",
    `Output path: \`${output}\``,
    "The authoring session revision advances by one with each recorded lane. Preview the record below; it prints the exact `expectedRevision` to pass as `--expected-revision`.",
    "",
    "Preview the record (this changes no file):",
    `\`badger create record --project ${project} --lane ${details.lane} --file ${output} --json\``,
    "",
    "Only after the person confirms the preview digest and revision, run:",
    `\`badger create record --project ${project} --lane ${details.lane} --file ${output} --expected-revision <n> --digest <digest> --confirm\``,
    "",
    footer(context),
  ].join("\n");
}

export function renderAssemblePrompt(context: PromptContext): string {
  const project = projectFlag(context);
  return [
    header(context, "Assemble the authored package"),
    "",
    "Input files:",
    inputFiles(context),
    "- all six recorded authoring lanes under `.badger/`",
    "",
    "Preview the assembly (this changes no file):",
    `\`badger create assemble --project ${project} --json\``,
    "",
    "After the person confirms the preview digest, run:",
    `\`badger create assemble --project ${project} --digest <digest> --confirm\``,
    "",
    "Output path: the assembled package under `.badger/drafts/${context.state.name}/`.",
    "Schema: the existing assembled authoring package records.",
    "",
    footer(context),
  ].join("\n");
}

export function renderEvaluatePrompt(context: PromptContext): string {
  const project = projectFlag(context);
  return [
    header(context, "Evaluate the assembled package"),
    "",
    "Input files:",
    "- the assembled package under `.badger/drafts/" +
      context.state.name +
      "/`",
    "- the authoring records and evaluation manifest under `.badger/`",
    "",
    "Run evaluation and print readiness:",
    `\`badger create evaluate --project ${project} --json\``,
    "",
    "Output path: `.badger/eval/${context.state.name}.json`.",
    "Schema: the existing `EvalReport` and `CompositeReadiness`.",
    "",
    footer(context),
  ].join("\n");
}

export function renderApprovePrompt(context: PromptContext): string {
  const project = projectFlag(context);
  return [
    header(context, "Approve the evaluated package"),
    "",
    "Input files:",
    `- evaluation report \`.badger/eval/${context.state.name}.json\``,
    "- the assembled package under `.badger/drafts/" +
      context.state.name +
      "/`",
    "",
    "Preview approval readiness (this changes no file):",
    `\`badger create approve --project ${project} --reviewer <reviewer> --json\``,
    "",
    "The named reviewer must be a person. After that person confirms the preview digest, run:",
    `\`badger create approve --project ${project} --reviewer <reviewer> --digest <digest> --confirm\``,
    "",
    "Output path: no output file; the kernel records the review in Creator state.",
    "Schema: the existing `approveReview` readiness evidence.",
    "",
    footer(context),
  ].join("\n");
}

export function renderPublishPrompt(context: PromptContext): string {
  const project = projectFlag(context);
  return [
    header(context, "Publish the approved package"),
    "",
    "Input files:",
    `- approval in \`.badger/states/${context.state.name}.json\``,
    "- the approved package under `.badger/drafts/" + context.state.name + "/`",
    "",
    "Preview publication (this changes no file):",
    `\`badger create publish --project ${project} --json\``,
    "",
    "After the person confirms the preview digest, run:",
    `\`badger create publish --project ${project} --digest <digest> --confirm\``,
    "",
    "Output path: `.badger/published/${context.state.name}/`.",
    "Schema: the existing `publishState` records.",
    "",
    footer(context),
  ].join("\n");
}

export function renderInstallPrompt(context: PromptContext): string {
  const project = projectFlag(context);
  return [
    header(context, "Install the published package"),
    "",
    "Input files:",
    `- published package \`.badger/published/${context.state.name}/\``,
    "- the published package hash recorded in `.badger/create/state.json`",
    "",
    "Preview the host install (this changes no file):",
    `\`badger create install --project ${project} --host <host> --scope <project|user> --json\``,
    "",
    "After the person confirms the preview digest, run:",
    `\`badger create install --project ${project} --host <host> --scope <project|user> --digest <digest> --confirm\``,
    "",
    "Output path: the Agent host configuration and Skill directory chosen by `badger-hosts`.",
    "Schema: the existing `badger-hosts` host plan and registry.",
    "",
    footer(context),
  ].join("\n");
}
