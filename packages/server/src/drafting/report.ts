import {
  canonicalHash,
  blocksPackageReview,
  concernsDeferredAfterAuthoring,
  isPackageWritingOrReview,
  type AuthoringLaneOutput,
} from "@realityjunky/badger";
import type { DraftingJobRow } from "./jobs.js";
import type { PackageDraft } from "./schema.js";

export function packageOutputs(draft: PackageDraft) {
  return [
    draft.laneOutput,
    ...(draft.nodeGuidance ? [draft.nodeGuidance] : []),
    ...(draft.packageReview ? [draft.packageReview] : []),
  ];
}

export function reviewTarget(contextHash: string, draft: PackageDraft) {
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

export function isMappedReview(job: DraftingJobRow) {
  const authoring = job.context_bundle.authoring;
  return (
    !!authoring?.mapped &&
    (job.kind === "review-vote" || !!authoring.packageReview)
  );
}

export function mappedDraftReadiness(
  job: DraftingJobRow,
  draft: PackageDraft | null,
  manualQuestions: readonly { jobId: string; question: string }[],
) {
  const blockers: string[] = [];
  if (job.context_bundle.authoring?.mapped) {
    for (const output of draft ? packageOutputs(draft) : [])
      if (!mappedOutputReady(output))
        blockers.push(`${output.lane}: ${output.summary ?? output.status}`);
    for (const item of manualQuestions)
      if (item.jobId === job.id)
        blockers.push(
          "Awaiting manual Questionnaire decision: " + item.question,
        );
  }
  return {
    blockers,
    reviewNeeded:
      !!job.context_bundle.authoring?.packageReview && !draft?.packageReview,
  };
}

export function reportObservations(outputs: (AuthoringLaneOutput | null)[]) {
  return outputs.flatMap((output) => {
    if (!output) return [];
    const findings = [
      ...(output.findings ?? []),
      ...(output.review?.findings ?? []),
    ];
    if (!findings.length && output.action)
      findings.push({
        severity: "important",
        problem: output.action.requirement,
        fix: output.action.prompt,
      });
    return findings.map((finding) => ({ finding, lane: output.lane }));
  });
}
