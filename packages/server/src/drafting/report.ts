import {
  authoringSession,
  type AuthoringLaneOutput,
} from "@realityjunky/badger";
export {
  packageOutputs,
  reviewTarget,
  mappedOutputReady,
} from "@realityjunky/badger";
import type { DraftingJobRow } from "./jobs.js";
import type { PackageDraft } from "./schema.js";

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
  const context = job.context_bundle.authoring;
  return authoringSession.review(
    {
      jobId: job.id,
      mapped: !!context?.mapped,
      packageReview: !!context?.packageReview,
    },
    draft,
    manualQuestions,
  );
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
