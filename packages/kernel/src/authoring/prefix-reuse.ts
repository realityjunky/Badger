import type { FactoryPlan, WorkflowProtocol } from "../types.js";
import { canonicalHash, sha256 } from "../util.js";
import { nodeSkillName } from "../workflow/name.js";
import { normalizeWorkflow } from "../workflow/contract.js";
import { guidanceNodePath, nodeContractMarkdown } from "./node-contract.js";
import { isRunVerification, findingSubjectKey } from "./findings.js";
import type { AuthoringHandoff } from "./dispatch.js";
import { authoringLaneClaimIds } from "./protocol.js";
import type {
  AuthoringLaneOutput,
  AuthoringLaneFinding,
  AuthoringReviewFinding,
} from "./types.js";

export interface PrefixReuse {
  packageId: string;
  packageHash: string;
  jobId: string;
  resultHash: string;
  fromPrefix: string;
  toPrefix: string;
  nodeCount: number;
}

function comparisonHash(plan: FactoryPlan) {
  const copy = structuredClone(plan);
  const map = copy.semanticDossier?.workingDossier;
  if (
    !map?.content.contract ||
    map.content.contract.nodeSkillPrefix !== copy.workflow.nodeSkillPrefix
  )
    return null;
  map.revision = 0;
  delete map.content.contract.nodeSkillPrefix;
  delete copy.workflow.nodeSkillPrefix;
  return canonicalHash(copy);
}

function prefixOnlyChange(previous: FactoryPlan, current: FactoryPlan) {
  const fromPrefix =
    previous.workflow.nodeSkillPrefix ?? previous.workflow.name;
  const toPrefix = current.workflow.nodeSkillPrefix ?? current.workflow.name;
  if (fromPrefix === toPrefix) return null;
  const original = comparisonHash(previous);
  if (!original || original !== comparisonHash(current)) return null;
  return { fromPrefix, toPrefix };
}

export function reusePrefixWriting(input: {
  previous: FactoryPlan;
  current: FactoryPlan;
  source: Pick<
    PrefixReuse,
    "packageId" | "packageHash" | "jobId" | "resultHash"
  >;
  entry: AuthoringLaneOutput;
  nodes: AuthoringLaneOutput;
  review: AuthoringLaneOutput;
  handoff: Pick<AuthoringHandoff, "hashes" | "writerMaterials">;
  protocol: { path: string; hash: string; text: string };
}) {
  const change = prefixOnlyChange(input.previous, input.current);
  if (
    !change ||
    input.entry.lane !== "workflow-entry" ||
    input.nodes.lane !== "skill-core" ||
    input.review.lane !== "skill-review" ||
    !input.review.review?.passed ||
    [input.entry, input.nodes, input.review].some(
      (output) =>
        output.action ||
        (output.status !== "DONE" && output.status !== "DONE_WITH_CONCERNS"),
    ) ||
    input.entry.review ||
    input.nodes.review ||
    input.handoff.writerMaterials?.workflowProtocolPath !==
      input.protocol.path ||
    sha256(input.protocol.text) !== input.protocol.hash
  )
    return null;
  const workflow: WorkflowProtocol = JSON.parse(input.protocol.text);
  const old = normalizeWorkflow(input.previous.workflow).protocol;
  if (
    canonicalHash(workflow) !==
      canonicalHash(normalizeWorkflow(input.current.workflow).protocol) ||
    canonicalHash({ ...old, nodeSkillPrefix: workflow.nodeSkillPrefix }) !==
      canonicalHash(workflow)
  )
    return null;
  const active = workflow.nodes.filter((node) => !node.disabled);
  const paths = new Map<string, string>([["SKILL.md", "SKILL.md"]]);
  const priorNames: string[] = [];
  for (const node of active) {
    paths.set(
      "../" + guidanceNodePath(old, node),
      "../" + guidanceNodePath(workflow, node),
    );
    priorNames.push(nodeSkillName(old, node.id));
  }
  if (
    !active.length ||
    paths.size !== active.length + 1 ||
    new Set(paths.values()).size !== paths.size
  )
    return null;
  const entry = input.entry.artifacts?.[0];
  const nodes = new Map(
    input.nodes.artifacts?.map((artifact) => [artifact.path, artifact]),
  );
  if (
    input.entry.artifacts?.length !== 1 ||
    entry?.path !== "SKILL.md" ||
    nodes.size !== active.length ||
    input.nodes.artifacts?.length !== active.length
  )
    return null;

  const citation = (pointer: string) =>
    `${input.protocol.path} ${pointer} (SHA-256 ${input.protocol.hash})`;
  const origin = `Reviewed package ${input.source.packageHash}, job ${input.source.jobId}, result ${input.source.resultHash}`;
  function guidance(
    artifact: NonNullable<typeof entry>,
    id: string,
    pointer: string,
  ) {
    const content = artifact.content;
    const path = paths.get(artifact.path);
    if (
      !path ||
      !content ||
      artifact.contentPath !== undefined ||
      artifact.present === false ||
      (artifact.contentHash !== undefined &&
        sha256(content) !== artifact.contentHash) ||
      priorNames.some((name) => content.includes(name))
    )
      return null;
    return {
      artifact: { path, content },
      claim: {
        id,
        paths: [path],
        status: "SUPPORTED" as const,
        summary:
          "Retained the reviewed guidance for the unchanged workflow contract.",
        evidence: [
          citation(pointer),
          `${origin}, ${artifact.path} (SHA-256 ${sha256(content)})`,
        ],
      },
    };
  }
  const [entryClaim] = authoringLaneClaimIds("workflow-entry");
  const nodeClaims = authoringLaneClaimIds("skill-core", {
    activeNodeIds: active.map((node) => node.id),
  });
  const entryText = guidance(entry, entryClaim, "/nodes");
  if (!entryText) return null;
  const nodeText = [];
  for (const [index, node] of active.entries()) {
    const prior = nodes.get("../" + guidanceNodePath(old, node));
    if (!prior?.content?.includes(nodeContractMarkdown(workflow, node)))
      return null;
    const text = guidance(
      prior,
      nodeClaims[index],
      `/nodes/${workflow.nodes.indexOf(node)}`,
    );
    if (!text) return null;
    nodeText.push(text);
  }
  const obligations = new Map<string, AuthoringLaneFinding>();
  for (const finding of [
    ...(input.entry.findings ?? []),
    ...(input.nodes.findings ?? []),
    ...(input.review.findings ?? []),
    ...input.review.review.findings,
    ...(input.review.review.voterEvidence ?? []).flatMap(
      (vote) => vote.findings,
    ),
  ]) {
    const disposition = finding.disposition;
    if (!disposition || !isRunVerification(disposition)) return null;
    const key = disposition.findingId ?? findingSubjectKey(disposition);
    const path = finding.path && (paths.get(finding.path) ?? finding.path);
    const {
      evidence: _evidence,
      lens: _lens,
      source: _source,
      voterIds: _voterIds,
      ...details
    }: AuthoringReviewFinding = finding;
    const carried = {
      ...details,
      ...(path && { path }),
      evidence: [citation("/nodes"), origin],
    };
    const text = JSON.stringify({ ...details, path });
    if (priorNames.some((name) => text.includes(name))) return null;
    const seen = obligations.get(key);
    if (seen && canonicalHash(seen.disposition) !== canonicalHash(disposition))
      return null;
    if (!seen) obligations.set(key, carried);
  }
  const writer = (
    lane: string,
    documents: NonNullable<typeof entryText>[],
    findings: AuthoringLaneFinding[],
  ): AuthoringLaneOutput => ({
    ...input.handoff.hashes,
    schemaVersion: 2,
    lane,
    status: "DONE",
    summary:
      "Reused reviewed writing after a Node Skill prefix change. The current package requires a fresh review.",
    artifacts: documents.map((item) => item.artifact),
    claims: documents.map((item) => item.claim),
    findings,
  });
  return {
    reuse: { ...input.source, ...change, nodeCount: active.length },
    draft: {
      laneOutput: writer("workflow-entry", [entryText], []),
      nodeGuidance: writer("skill-core", nodeText, [...obligations.values()]),
    },
  };
}
