import { describe, expect, it } from "vitest";
import { reusePrefixWriting } from "../src/authoring/prefix-reuse.js";
import type {
  AuthoringLaneFinding,
  AuthoringReviewFinding,
} from "../src/authoring/types.js";
import {
  emptyWorkingDossier,
  WORKING_DOSSIER_FIELDS,
} from "../src/factory/working-dossier.js";
import { normalizeWorkflow } from "../src/workflow/contract.js";
import { sha256 } from "../src/util.js";
import { questionnaireFixture } from "./fixtures/semantic-dossier.js";

function fixture() {
  const { factoryPlan: previous, dossier } = questionnaireFixture();
  const [first] = previous.workflow.customNodes;
  previous.workflow.customNodes.push({ ...first, id: "pre-prepare" });
  previous.semanticDossier = {
    ...dossier,
    workingDossier: {
      revision: 6,
      pinsHash: "a".repeat(64),
      pins: [],
      fields: WORKING_DOSSIER_FIELDS,
      scriptEffects: [],
      content: {
        ...emptyWorkingDossier(),
        contract: { nodes: {}, outputSchemas: [] },
      },
    },
  };
  const current = structuredClone(previous);
  current.workflow.nodeSkillPrefix = "pw";
  current.semanticDossier!.workingDossier!.revision++;
  current.semanticDossier!.workingDossier!.content.contract!.nodeSkillPrefix =
    "pw";
  const text = JSON.stringify(normalizeWorkflow(current.workflow).protocol);
  const path = "inputs/5-workflow-protocol.json";
  const hashes = {
    protocolHash: sha256("protocol"),
    authoringPlanHash: sha256("plan"),
    workflowProtocolHash: sha256(text),
    sourceEvidenceHash: sha256("source"),
    authoringInputHash: sha256("input"),
    semanticDossierHash: sha256("dossier"),
  };
  return {
    current,
    previous,
    source: {
      packageId: "previous",
      jobId: "reviewed",
      packageHash: sha256("package"),
      resultHash: sha256("result"),
    },
    handoff: {
      hashes,
      writerMaterials: { workflowProtocolPath: path, fragments: [] },
    },
    protocol: { text, hash: sha256(text), path },
    entry: {
      lane: "workflow-entry",
      status: "DONE",
      artifacts: [{ path: "SKILL.md", content: "Entry text." }],
    },
    nodes: {
      lane: "skill-core",
      status: "DONE",
      artifacts: [
        {
          path: "../prepared-workflow-pre-prepare/SKILL.md",
          content: "First step.",
        },
        {
          path: "../prepared-workflow-prepare/SKILL.md",
          content: "Second step.",
        },
      ],
    },
    review: {
      lane: "skill-review",
      status: "DONE",
      review: {
        passed: true,
        findings: [] as AuthoringReviewFinding[],
        evidenceSource: "llm-single",
        reviewedAt: "2026-12-01T00:00:00Z",
      },
      findings: [] as AuthoringLaneFinding[],
    },
  } satisfies Parameters<typeof reusePrefixWriting>[0];
}

describe("prefix-only writing reuse", () => {
  it("binds by Node ID, regenerates evidence and carries only Run obligations into review", () => {
    const input = fixture();
    input.review.findings.push({
      severity: "important",
      problem: "Confirm at execution.",
      path: input.nodes.artifacts[0].path,
      evidence: ["obsolete citation"],
      disposition: {
        route: "verification",
        due: "run",
        subject: "Execution",
        target: "check",
        acceptance: "Check the receipt.",
        authority: "Operator",
        findingId: "existing",
      },
    });
    const reviewed = input.review.findings[0];
    input.review.review.findings.push(reviewed, {
      ...reviewed,
      voterIds: ["old-reviewer"],
      source: "provider",
      lens: "contract-fit",
      disposition: { ...reviewed.disposition!, findingId: "second" },
    });
    const snapshot = structuredClone(input);
    const reused = reusePrefixWriting(input)!;
    expect(input).toEqual(snapshot);
    expect(reused.draft.nodeGuidance.artifacts).toEqual([
      { path: "../pw-prepare/SKILL.md", content: "Second step." },
      { path: "../pw-pre-prepare/SKILL.md", content: "First step." },
    ]);
    expect(reused.draft.nodeGuidance).toMatchObject(input.handoff.hashes);
    expect(reused.draft.nodeGuidance.findings).toMatchObject([
      {
        path: "../pw-pre-prepare/SKILL.md",
        disposition: { findingId: "existing", due: "run" },
      },
      { disposition: { findingId: "second", due: "run" } },
    ]);
    expect(JSON.stringify(reused.draft)).not.toContain("obsolete citation");
    expect(JSON.stringify(reused.draft)).not.toContain("old-reviewer");
    expect(reused.draft).not.toHaveProperty("packageReview");
    expect(reusePrefixWriting(input)).toEqual(reused);
    input.review.review.findings[0] = {
      ...reviewed,
      disposition: { ...reviewed.disposition!, acceptance: "Other evidence" },
    };
    expect(reusePrefixWriting(input)).toBeNull();
  });

  it("restores workflow-name paths when the prefix is cleared", () => {
    const input = fixture();
    const shortened = reusePrefixWriting(input)!;
    const text = JSON.stringify(
      normalizeWorkflow(input.previous.workflow).protocol,
    );
    const restored = reusePrefixWriting({
      ...input,
      previous: input.current,
      current: input.previous,
      protocol: { ...input.protocol, text, hash: sha256(text) },
      handoff: {
        ...input.handoff,
        hashes: { ...input.handoff.hashes, workflowProtocolHash: sha256(text) },
      },
      entry: shortened.draft.laneOutput,
      nodes: shortened.draft.nodeGuidance,
    });
    expect(restored?.draft.nodeGuidance.artifacts).toEqual(
      [...input.nodes.artifacts].reverse(),
    );
  });

  it.each([
    "source",
    "pin",
    "behavior",
    "map",
    "missing",
    "duplicate",
    "prose",
    "tampered",
    "blocked",
    "protocol",
    "review",
    "finding",
    "same",
  ])("declines an unsafe or inapplicable change to %s", (change) => {
    const input = fixture();
    const { current, nodes } = input;
    switch (change) {
      case "source":
        current.skillSources[0].name = "other";
        break;
      case "pin":
        current.semanticDossier!.workingDossier!.pinsHash = sha256("other");
        break;
      case "behavior":
        current.workflow.customNodes[0].responsibility = "Different";
        break;
      case "map":
        current.semanticDossier!.workingDossier!.content.fields.extra = {
          state: "missing",
        };
        break;
      case "missing":
        nodes.artifacts.pop();
        break;
      case "duplicate":
        nodes.artifacts[0].path = nodes.artifacts[1].path;
        break;
      case "prose":
        input.entry.artifacts[0].content +=
          " See prepared-workflow-prepare/SKILL.md.";
        break;
      case "tampered":
        Object.assign(nodes.artifacts[0], { contentHash: sha256("other") });
        break;
      case "blocked":
        Object.assign(nodes, { status: "BLOCKED" });
        break;
      case "protocol":
        input.protocol.hash = sha256("other");
        break;
      case "review":
        Object.assign(input.review.review, { passed: false });
        break;
      case "finding":
        input.review.findings.push({
          severity: "important",
          problem: "Needs an answer.",
        });
        break;
      case "same":
        input.current = structuredClone(input.previous);
        break;
    }
    expect(reusePrefixWriting(input)).toBeNull();
  });
});
