import {
  blocksPackageReview,
  concernsDeferredToEvaluation,
  type AuthoringLaneOutput,
} from "@realityjunky/badger";

export function mappedOutputReady(output: AuthoringLaneOutput) {
  const blocking =
    output.lane === "skill-review"
      ? blocksPackageReview
      : (finding: NonNullable<AuthoringLaneOutput["findings"]>[number]) =>
          finding.severity !== "minor";
  return (
    (output.status === "DONE" || concernsDeferredToEvaluation(output)) &&
    !(output.findings ?? []).some(blocking) &&
    !(output.review?.findings ?? []).some(blocking)
  );
}

export function findingQuestion(
  acceptance: string,
  alternatives: (string | undefined)[],
) {
  return (
    [acceptance, ...alternatives]
      .map((text) => text?.match(/^[\s\S]*[?？]/u)?.[0]?.trim())
      .find(Boolean) ?? acceptance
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
