import { Link } from "react-router-dom";
import type { FindingDisposition, FindingRoute } from "@realityjunky/badger";
import type { FindingWords, Observation, Work } from "./findingLabels.js";

export function findingArea(
  route: FindingRoute | undefined,
  mapped: boolean,
  words: FindingWords,
) {
  if (!route) return words.unassigned;
  return mapped && route === "plan" ? words.mappedPlan : words[route];
}

export function nextStep(route: FindingRoute | undefined, words: FindingWords) {
  if (!route) return words.noPlan;
  return {
    sources: words.whyOpen,
    plan: words.whyPlan,
    implementation: words.whyImpl,
    verification: words.whyVerify,
    lane: words.whyLane,
    question: words.questionHint,
    dossier: words.whyDossier,
    proposal: words.whyProposal,
    badger: words.whyBadger,
  }[route];
}

export function jobName(kind: string, words: FindingWords) {
  const names: Record<string, string> = {
    "draft-dispositions": words.groupJob,
    "implement-finding": words.implJob,
    "verify-finding": words.verifyJob,
    "draft-plan": words.planJob,
    "authoring-lane": words.laneJob,
    "review-vote": words.reviewJob,
  };
  return names[kind] ?? kind;
}

export function jobStatus(status: string, words: FindingWords) {
  const names: Record<string, string> = {
    queued: words.queue,
    claimed: words.claimed,
    submitted: words.submitted,
    accepted: words.accepted,
    cancelled: words.cancelled,
    rejected: words.rejected,
  };
  return names[status] ?? status;
}

export function sourceLane(lane: string, words: FindingWords) {
  const names: Record<string, string> = {
    script: words.laneScript,
    reference: words.laneReference,
    "pause-points": words.lanePause,
    "workflow-entry": words.laneEntry,
    "skill-core": words.laneCore,
    "skill-review": words.laneReview,
  };
  return names[lane] ?? lane;
}
function reportReference(item: Observation, words: FindingWords) {
  return `${sourceLane(item.lane, words)} · ${words.item} ${item.ordinal + 1} · ${words.report} ${item.job_id.slice(0, 8)}`;
}

export function FindingReports({
  reports,
  packageId,
  mapped,
  words,
}: {
  reports: Observation[];
  packageId: string | null;
  mapped: boolean;
  words: FindingWords;
}) {
  if (!reports.length) return null;
  return (
    <details className="finding-reports">
      <summary>
        {words.showSources} ({reports.length})
      </summary>
      <ul>
        {reports.map((item) => (
          <li key={item.id}>
            <strong>{reportReference(item, words)}</strong>
            <p className="muted">
              {item.package_id === packageId
                ? words.currentBuild
                : words.earlierBuild}{" "}
              ·{" "}
              {item.built_at && (
                <time dateTime={item.built_at}>
                  {new Date(item.built_at).toLocaleDateString()} ·{" "}
                </time>
              )}
              {item.package_id.slice(0, 8)} ·{" "}
              {item.current ? words.currentRevision : words.history}
              {item.reported_at && (
                <time dateTime={item.reported_at}>
                  {" "}
                  · {new Date(item.reported_at).toLocaleDateString()}
                </time>
              )}
              {item.result_hash && " · " + item.result_hash.slice(0, 8)}
            </p>
            <p>{item.finding.problem}</p>
            <p>
              <strong>{words.asReported}</strong> ·{" "}
              {findingArea(item.finding.disposition?.route, mapped, words)}
            </p>
            {item.finding.fix && <p>{item.finding.fix}</p>}
            {item.finding.evidence?.map((entry, index) => (
              <p key={index}>{entry}</p>
            ))}
            {item.priorRepairs?.map((repair) => (
              <p key={repair.jobId}>
                <Link
                  to={{
                    search: "?planDraft=" + encodeURIComponent(repair.jobId),
                    hash: "plan",
                  }}
                >
                  {words.repair}
                </Link>{" "}
                · {repair.explanation}
              </p>
            ))}
          </li>
        ))}
      </ul>
    </details>
  );
}

export function FindingWorkResult({
  job,
  observations,
  mapped,
  words,
}: {
  job: Work;
  observations: Observation[];
  mapped: boolean;
  words: FindingWords;
}) {
  const result = job.result;
  if (!result) return null;
  const groups = result.dispositions as
    { observationIds: string[]; disposition: FindingDisposition }[] | undefined;
  const implementation = result.implementation as
    | {
        summary: string;
        tests: string;
        changes: { path: string }[];
        missing?: string;
      }
    | undefined;
  const check = result.verification as
    | {
        outcome: string;
        fixture: string;
        environment: string;
        evidence: string;
      }
    | undefined;
  return (
    <>
      {groups && (
        <>
          <p>{words.afterApprove}</p>
          <ol className="finding-groups">
            {groups.map((group, index) => (
              <li key={index}>
                <strong>{group.disposition.subject}</strong>
                <dl className="finding-facts">
                  <dt>{words.area}</dt>
                  <dd>{findingArea(group.disposition.route, mapped, words)}</dd>
                  <dt>{words.expected}</dt>
                  <dd>{group.disposition.acceptance}</dd>
                  <dt>{words.checkReason}</dt>
                  <dd>{group.disposition.authority}</dd>
                  <dt>{words.when}</dt>
                  <dd>
                    {group.disposition.due === "run"
                      ? words.dueRun
                      : group.disposition.due === "review"
                        ? words.dueReview
                        : words.dueAssembly}
                  </dd>
                  <dt>{words.target}</dt>
                  <dd>
                    <code>{group.disposition.target}</code>
                  </dd>
                  <dt>{words.showSources}</dt>
                  <dd>
                    {group.observationIds
                      .map((id) => {
                        const report = observations.find(
                          (item) => item.id === id,
                        );
                        return report ? reportReference(report, words) : id;
                      })
                      .join(" / ")}
                  </dd>
                </dl>
              </li>
            ))}
          </ol>
        </>
      )}
      {implementation && (
        <>
          <p>{implementation.summary}</p>
          <strong>{words.tests}</strong>
          <p>{implementation.tests}</p>
          <strong>{words.fileChanges}</strong>
          {implementation.changes.length ? (
            <ul>
              {implementation.changes.map((change) => (
                <li key={change.path}>
                  <code>{change.path}</code>
                </li>
              ))}
            </ul>
          ) : (
            <p>{words.noFilesChange}</p>
          )}
          {implementation.missing && <p>{implementation.missing}</p>}
        </>
      )}
      {check && (
        <dl className="finding-facts">
          <dt>{words.outcome}</dt>
          <dd>{check.outcome}</dd>
          <dt>{words.fixture}</dt>
          <dd>{check.fixture}</dd>
          <dt>{words.environment}</dt>
          <dd>{check.environment}</dd>
          <dt>{words.proof}</dt>
          <dd>{check.evidence}</dd>
        </dl>
      )}
      <details open={!groups && !implementation && !check}>
        <summary>{words.raw}</summary>
        <pre className="package-file-preview">
          {JSON.stringify(result, null, 2)}
        </pre>
      </details>
    </>
  );
}
