import { canonicalHash } from "../util.js";
import type { WorkflowProtocol } from "../types.js";
import type {
  AuthoringLaneId,
  AuthoringLaneOutput,
  AuthoringPlan,
} from "./types.js";
import type { AuthoringHandoff } from "./dispatch.js";
import {
  AUTHORING_OUTPUT_LIMIT_BYTES,
  validateAuthoringLaneOutput,
} from "./lifecycle.js";
import { preflightWriterGuidance } from "./cross-validation.js";
import { isPackageWritingOrReview, blocksPackageReview } from "./findings.js";
import { concernsDeferredAfterAuthoring } from "./concerns.js";

export interface AuthoringDraft {
  laneOutput: AuthoringLaneOutput;
  nodeGuidance?: AuthoringLaneOutput;
  packageReview?: AuthoringLaneOutput;
}

export interface AuthoringDraftContext {
  lane: AuthoringLaneId;
  contextHash: string;
  handoff: AuthoringHandoff;
  plan: AuthoringPlan;
  files: { path: string; text: string; hash: string }[];
  findingHistory?: Parameters<typeof validateAuthoringLaneOutput>[4];
  pins: readonly { skillId: string; hash: string }[];
  companion: boolean;
  packageReview: boolean;
  saved?: AuthoringDraft | null;
}

export class AuthoringDraftError extends Error {
  constructor(
    readonly code: "invalid" | "stale" | "oversized",
    message: string,
    readonly details?: { findings: string[] },
  ) {
    super(message);
  }
}

export function packageOutputs(draft: AuthoringDraft) {
  return [
    draft.laneOutput,
    ...(draft.nodeGuidance ? [draft.nodeGuidance] : []),
    ...(draft.packageReview ? [draft.packageReview] : []),
  ];
}

export function reviewTarget(contextHash: string, draft: AuthoringDraft) {
  return canonicalHash({
    contextHash,
    laneOutput: draft.laneOutput,
    nodeGuidance: draft.nodeGuidance,
  });
}

export function mappedOutputReady(output: AuthoringLaneOutput) {
  const blocking = isPackageWritingOrReview(output.lane)
    ? blocksPackageReview
    : (finding: NonNullable<AuthoringLaneOutput["findings"]>[number]) =>
        finding.severity !== "minor";
  return (
    (output.status === "DONE" ||
      concernsDeferredAfterAuthoring(output, output.lane)) &&
    !(output.findings ?? []).some(blocking) &&
    !(output.review?.findings ?? []).some(blocking)
  );
}

export function reviewAuthoringDraft(
  context: { jobId: string; mapped: boolean; packageReview: boolean },
  draft: AuthoringDraft | null,
  manualQuestions: readonly { jobId: string; question: string }[],
) {
  const blockers: string[] = [];
  if (context.mapped) {
    for (const output of draft ? packageOutputs(draft) : [])
      if (!mappedOutputReady(output))
        blockers.push(`${output.lane}: ${output.summary ?? output.status}`);
    for (const item of manualQuestions)
      if (item.jobId === context.jobId)
        blockers.push(
          "Awaiting manual Questionnaire decision: " + item.question,
        );
  }
  return {
    blockers,
    reviewNeeded: !!context.packageReview && !draft?.packageReview,
  };
}

export function submitAuthoringDraft(
  context: AuthoringDraftContext,
  draft: AuthoringDraft,
) {
  const { laneOutput, nodeGuidance, packageReview } = draft;
  if (context.companion) {
    if (!nodeGuidance)
      throw new AuthoringDraftError(
        "invalid",
        "Include the node guidance with the entry Skill",
      );
    checkLaneOutput(context, nodeGuidance, "skill-core");
  }
  const output = checkLaneOutput(context, laneOutput, context.lane);
  if (packageReview) {
    const saved = context.saved;
    const target = reviewTarget(context.contextHash, draft);
    if (
      !context.packageReview ||
      !saved ||
      !("laneOutput" in saved) ||
      target !== reviewTarget(context.contextHash, saved) ||
      !nodeGuidance ||
      !mappedOutputReady(output) ||
      !mappedOutputReady(nodeGuidance)
    )
      throw new AuthoringDraftError(
        "invalid",
        "Save the revised guidance without packageReview first. Review the new draft hash in this claim.",
      );
    checkLaneOutput(context, packageReview, "skill-review");
    const vote = packageReview.review;
    if (
      mappedOutputReady(packageReview) &&
      (vote?.evidenceSource !== "llm-single" ||
        !vote.passed ||
        vote.voterEvidence?.length !== 1 ||
        !vote.voterEvidence[0]?.passed)
    )
      throw new AuthoringDraftError(
        "invalid",
        "Include the passing quick review vote for this draft.",
      );
    if (vote?.voterEvidence?.some((item) => item.reviewedDraftHash !== target))
      throw new AuthoringDraftError(
        "invalid",
        "The vote's reviewedDraftHash is stale. Review the latest saved guidance.",
      );
  }
  if (
    nodeGuidance &&
    mappedOutputReady(output) &&
    mappedOutputReady(nodeGuidance)
  ) {
    const issues = writerGuidanceBlockers(context, output, nodeGuidance);
    if (issues.length)
      throw new AuthoringDraftError(
        "invalid",
        "Repair the package writer guidance before handoff",
        { findings: issues },
      );
  }
  return output;
}

export function writerGuidanceBlockers(
  authoring: Pick<AuthoringDraftContext, "plan" | "handoff" | "files">,
  entry: AuthoringLaneOutput,
  nodes: AuthoringLaneOutput,
): string[] {
  const materials = authoring.handoff.writerMaterials;
  if (!materials) return [];
  const files = new Map(authoring.files.map((file) => [file.path, file]));
  const protocol = files.get(materials.workflowProtocolPath);
  if (!protocol)
    throw new AuthoringDraftError(
      "stale",
      "The frozen writer handoff is missing its workflow protocol",
    );
  const documents = materials.fragments.map((fragment) => {
    const source = files.get(fragment.path);
    if (!source || source.hash !== fragment.sha256)
      throw new AuthoringDraftError(
        "stale",
        "The writer's accepted reference changed",
      );
    return { path: fragment.leaf, content: source.text };
  });
  for (const output of [entry, nodes]) {
    for (const artifact of output.artifacts ?? []) {
      if (artifact.content !== undefined)
        documents.push({ path: artifact.path, content: artifact.content });
    }
  }
  return preflightWriterGuidance({
    workflow: JSON.parse(protocol.text) as WorkflowProtocol,
    workflowProtocolHash: authoring.plan.workflowProtocolHash,
    documents,
  });
}

function checkLaneOutput(
  context: AuthoringDraftContext,
  output: AuthoringLaneOutput,
  lane: AuthoringLaneId,
) {
  if (Buffer.byteLength(JSON.stringify(output)) > AUTHORING_OUTPUT_LIMIT_BYTES)
    throw new AuthoringDraftError(
      "oversized",
      `Authoring lane output exceeds ${AUTHORING_OUTPUT_LIMIT_BYTES / 1024} KiB`,
    );
  const artifacts = Array.isArray(output.artifacts) ? output.artifacts : [];
  if (artifacts.some((artifact) => artifact?.contentPath !== undefined))
    throw new AuthoringDraftError(
      "invalid",
      "Submit authored content inline; host file paths grant no service access",
    );
  const authoring = context;
  const proposal = artifacts.some((artifact) => artifact?.content !== undefined)
    ? authoring.files.find(
        (file) => file.path === authoring.handoff.confirmedProposal?.path,
      )
    : undefined;
  const findings = validateAuthoringLaneOutput(
    output,
    authoring.plan,
    lane,
    proposal ? JSON.parse(proposal.text).workflow : undefined,
    authoring.findingHistory,
  );
  const target = output.action?.target;
  if (authoring.handoff.sharedBriefPath) {
    if (output.action?.kind === "bug" && !output.action.area)
      findings.push("Name the Badger area responsible for the reported issue");
    if (
      output.status === "DONE_WITH_CONCERNS" &&
      (!Array.isArray(output.findings) ||
        !output.findings.length ||
        output.findings.some((finding) =>
          output.schemaVersion === 2
            ? !finding?.disposition?.acceptance
            : !finding?.owner?.trim() || !finding?.fix?.trim(),
        ))
    )
      findings.push("Give each concern an owner and a next action");
  }
  if (
    target?.stage === "sources" &&
    !context.pins.some(
      (pin) => pin.skillId === target.skillId && pin.hash === target.skillHash,
    )
  )
    findings.push(
      "The Sources repair must name a Skill and hash pinned by this job",
    );
  if (findings.length)
    throw new AuthoringDraftError(
      "invalid",
      "Repair the kernel's authoring output findings",
      { findings },
    );
  return output;
}
