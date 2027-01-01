import {
  canonicalHash,
  findingBlocksGate,
  findingVerificationState,
  matchesFindingLane,
  type AuthoringLaneId,
  type FindingDisposition,
} from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import { toIsoString } from "../util.js";
import type { DraftingJobRow } from "../drafting/jobs.js";
import {
  questionChoices,
  readFindingDiscussion,
} from "../finding-questions.js";
import {
  currentSubject,
  indexFindingReports,
  packageInputs,
} from "./indexing.js";
import { observationFiles } from "./shared.js";
import type { FindingRow, Observation, WorkRow } from "./types.js";

export async function readFindings(tx: Queryable, versionId: string) {
  await indexFindingReports(tx, versionId);
  const findings = (
    await tx.query<FindingRow>(
      "select * from authoring_findings where workflow_version_id=$1 order by id",
      [versionId],
    )
  ).rows;
  const observations = (
    await tx.query<
      Observation & {
        finding_ids: string[];
        current: boolean;
        reported_at: Date | string;
        built_at: Date | string;
      }
    >(
      `select o.*,j.created_at as reported_at,pkg.generated_at as built_at,array(select l.finding_id from finding_observation_links l where l.observation_id=o.id order by 1) as finding_ids,
     (j.status <> 'rejected' and (j.status <> 'cancelled' or pkg.invalidated_at is not null) and exists(
       select 1 from finding_report_versions indexed where indexed.job_id=j.id and indexed.result_hash=o.result_hash
       and indexed.revision_key=coalesce(j.decision->>'confirmationHash',j.review_hash,j.result_hash))) as current
     from finding_observations o join drafting_jobs j on j.id=o.job_id join workflow_packages pkg on pkg.id=o.package_id where o.workflow_version_id=$1 order by j.created_at,o.ordinal`,
      [versionId],
    )
  ).rows.map((observation) => ({
    ...observation,
    reported_at: toIsoString(observation.reported_at),
    built_at: toIsoString(observation.built_at),
  }));
  if (observations.length) {
    const repairs = await tx.query<{
      job_id: string;
      plan_id: string;
      reports: { jobId: string; resultHash: string }[];
      resolutions: Record<string, { status: string; explanation: string }>;
    }>(
      `select id as job_id,decision->>'planVersionId' as plan_id,
        (select jsonb_agg(jsonb_build_object('jobId',report->>'jobId','resultHash',report->>'resultHash')) from jsonb_array_elements(context_bundle->'planRepair'->'reports') report) as reports,
        decision->'decision'->'resolutions' as resolutions from drafting_jobs
        where workflow_version_id=$1 and status='accepted' and context_bundle ? 'planRepair'
        and decision->'decision' ? 'resolutions' order by updated_at,id`,
      [versionId],
    );
    for (const repair of repairs.rows) {
      const hashes = new Map(
        (repair.reports ?? []).map((report) => [
          report.jobId,
          report.resultHash,
        ]),
      );
      for (const observation of observations) {
        const resolution =
          repair.resolutions[observation.job_id + "/" + observation.ordinal];
        if (
          resolution &&
          hashes.get(observation.job_id) === observation.result_hash
        ) {
          (observation.priorRepairs ??= []).push({
            jobId: repair.job_id,
            planVersionId: repair.plan_id,
            ...resolution,
          });
        }
      }
    }
  }
  const work = (
    await tx.query<WorkRow>(
      `select j.id,j.kind,j.status,j.revision,coalesce(case when j.status='accepted' then j.decision->'decision' end,j.review_result,j.result) as result,j.repair_feedback as feedback,w.basis_hash,w.subject_hash,w.source_candidate,
    array(select l.finding_id from finding_work_links l where l.job_id=j.id order by 1) as finding_ids
    from finding_work w join drafting_jobs j on j.id=w.job_id where w.workflow_version_id=$1 order by w.created_at,j.id`,
      [versionId],
    )
  ).rows;
  const inputs = await packageInputs(tx, versionId);
  const protocolHash =
    inputs.pkg && inputs.pkg.invalidated_at === null
      ? inputs.pkg.authoring_plan.workflowProtocolHash
      : null;
  const existingRepairs = (
    await tx.query<{ id: string; status: string; revision: number }>(
      "select id,status,revision from drafting_jobs where workflow_version_id=$1 and kind='draft-plan' and context_bundle ? 'planRepair' and not context_bundle ? 'findingWork' and deleted_at is null and status in ('claimed','queued','submitted') order by created_at,id",
      [versionId],
    )
  ).rows;
  const items = findings.map((row) => {
    const { hash: subjectHash, fileCount } = currentSubject(row, inputs);
    const adoptedSource =
      !!row.candidate_source_hash &&
      inputs.pins.some(
        (pin) =>
          pin.id === row.disposition?.sourceSkillId &&
          pin.hash === row.candidate_source_hash,
      );
    return {
      ...row,
      subjectHash,
      fileCount,
      status: findingVerificationState({
        dismissed:
          !!row.dismissal ||
          (!observations.some(
            (o) => o.current && o.finding_ids.includes(row.id),
          ) &&
            !work.some(
              (w) => w.status === "accepted" && w.finding_ids.includes(row.id),
            )),
        reviewed: row.reviewed,
        adoptedHash: adoptedSource ? subjectHash : row.adopted_hash,
        verifiedHash: row.verified_hash,
        currentHash: subjectHash,
        verifierCurrent:
          row.verified_requirement_hash === canonicalHash(row.disposition) &&
          (!row.disposition?.verifier ||
            (protocolHash !== null &&
              protocolHash === row.verified_protocol_hash)),
      }),
    };
  });
  const { questions, conversation, manualQuestions } =
    await readFindingDiscussion(tx, versionId, findings);
  const hash = canonicalHash({
    package: inputs.pkg?.id,
    findings: items.map((row) => [
      row.id,
      row.revision,
      row.status,
      row.subjectHash,
    ]),
    observations: observations.map((o) => [o.id, o.current, o.finding_ids]),
    work: work.map((w) => [w.id, w.revision]),
    existingRepairs,
    questions,
    ...(conversation.length && {
      conversation: conversation.map((entry) => entry.id),
    }),
  });
  return {
    hash,
    packageId: inputs.pkg?.id ?? null,
    protocolHash,
    pins: inputs.pins.map(({ id, hash, name }) => ({ id, hash, name })),
    laneTargets:
      inputs.pkg?.authoring_plan.lanes.map(
        ({ id, claims, derivedClaims, contentLeaves }) => ({
          id,
          targets: [
            ...new Set([...claims, ...derivedClaims, ...contentLeaves]),
          ],
        }),
      ) ?? [],
    findings: items.map((item) =>
      item.disposition?.route === "question" && !item.dismissal
        ? {
            ...item,
            questionChoices: questionChoices(
              item,
              observations,
              manualQuestions,
              questions,
            ),
          }
        : item,
    ),
    conversation,
    manualQuestions,
    observations,
    work,
    existingRepairs,
    questions,
  };
}
export async function findingHandoff(
  tx: Queryable,
  versionId: string,
  lanes: readonly AuthoringLaneId[],
) {
  const view = await readFindings(tx, versionId);
  const selectedLanes = new Set<string>(lanes);
  const items = view.findings.filter((item) => {
    const linked = view.observations.filter((o) =>
      o.finding_ids.includes(item.id),
    );
    if (item.dismissal || (!linked.some((o) => o.current) && !item.reviewed))
      return false;
    return (
      selectedLanes.has("skill-review") ||
      linked.some((observation) => selectedLanes.has(observation.lane)) ||
      (item.disposition?.route === "lane" &&
        view.laneTargets.some(
          (def) =>
            selectedLanes.has(def.id) &&
            matchesFindingLane(def.id, def.targets, item.disposition!.target),
        ))
    );
  });
  const ids = new Set(items.map((item) => item.id));
  const observations = view.observations.filter((o) =>
    o.finding_ids.some((id) => ids.has(id)),
  );
  const files = await observationFiles(tx, observations);
  const lastReportedDue = new Map<
    string,
    NonNullable<FindingDisposition["due"]>
  >();
  for (const observation of observations) {
    const disposition = observation.finding.disposition;
    if (disposition?.due && observation.current) {
      for (const id of observation.finding_ids) {
        lastReportedDue.set(
          JSON.stringify([id, disposition.route, disposition.target]),
          disposition.due,
        );
      }
    }
  }
  const history = items.map((item) => ({
    id: item.id,
    problem: item.problem,
    status: item.status,
    disposition:
      !item.disposition || item.reviewed || item.disposition.due
        ? item.disposition
        : {
            ...item.disposition,
            due: lastReportedDue.get(
              JSON.stringify([
                item.id,
                item.disposition.route,
                item.disposition.target,
              ]),
            ),
          },
    subjectHash: item.subjectHash,
    conversation: view.conversation.filter(
      (entry) =>
        entry.findingId === item.id &&
        entry.workRevision === item.work_revision,
    ),
    observations: observations
      .filter((o) => o.finding_ids.includes(item.id))
      .map((o) => ({
        jobId: o.job_id,
        resultHash: o.result_hash,
        ordinal: o.ordinal,
        lane: o.lane,
        current: o.current,
        problem: o.finding.problem,
        fix: o.finding.fix,
        citations: o.finding.evidence ?? [],
        evidenceFiles: o.evidenceFiles ?? [],
        unavailableInputs: o.unavailableInputs ?? [],
        ...(o.priorRepairs && { priorRepairs: o.priorRepairs }),
      })),
    work: view.work
      .filter((w) => w.finding_ids.includes(item.id))
      .map((w) => ({
        jobId: w.id,
        kind: w.kind,
        status: w.status,
        subjectHash: w.subject_hash,
        ...(w.status === "accepted" &&
          w.result &&
          ("verification" in w.result
            ? { verification: w.result.verification }
            : "implementation" in w.result
              ? {
                  implementation: {
                    summary: w.result.implementation.summary,
                    tests: w.result.implementation.tests,
                    missing: w.result.implementation.missing,
                  },
                }
              : {})),
      })),
  }));
  return { history, files };
}

export function findingAssignmentCurrent(
  job: DraftingJobRow,
  view: Awaited<ReturnType<typeof readFindings>>,
) {
  const work = job.context_bundle.findingWork;
  if (!work) return true;
  if (
    (job.kind === "authoring-lane" || job.kind === "review-vote") &&
    (job.package_id !== view.packageId || !view.protocolHash)
  )
    return false;
  if (
    work.prerequisiteEvidence?.some((e) => {
      const item = view.findings.find((f) => f.id === e.id);
      return (
        !item ||
        item.dismissal ||
        (item.status !== "verified" && item.status !== "awaiting-evidence") ||
        item.subjectHash !== e.hash
      );
    })
  )
    return false;
  if (work.verifier && work.verifierProtocolHash !== view.protocolHash)
    return false;
  if (
    work.sourcePin &&
    view.pins.find((pin) => pin.id === work.sourcePin!.skillId)?.hash !==
      work.sourcePin.hash
  )
    return false;
  const originalObservations = new Set(
    work.observations.map((observation) => observation.id),
  );
  return work.tasks.every((task) => {
    const finding = view.findings.find((candidate) => candidate.id === task.id);
    if (
      !finding ||
      finding.dismissal ||
      finding.work_revision !== task.workRevision
    )
      return false;
    if (
      (job.kind === "verify-finding" || job.kind === "implement-finding") &&
      finding.subjectHash !== task.targetHash
    )
      return false;
    return view.observations.some(
      (observation) =>
        observation.current &&
        originalObservations.has(observation.id) &&
        observation.finding_ids.includes(task.id),
    );
  });
}

export async function findingGate(
  tx: Queryable,
  versionId: string,
  gate: "assembly" | "review",
) {
  const view = await readFindings(tx, versionId);
  const manual = new Map<string, string[]>();
  for (const entry of view.manualQuestions) {
    const questions = manual.get(entry.findingId) ?? [];
    questions.push(entry.question);
    manual.set(entry.findingId, questions);
  }
  const current = view.findings.filter(
    (finding) =>
      (finding.reviewed || manual.has(finding.id)) && !finding.dismissal,
  );
  return {
    hash: current.length
      ? canonicalHash(
          current.map((finding) => [
            finding.id,
            finding.revision,
            finding.status,
            finding.subjectHash,
          ]),
        )
      : undefined,
    blockers: current
      .filter((finding) =>
        findingBlocksGate(
          finding.disposition,
          finding.reviewed || manual.has(finding.id),
          manual.has(finding.id) ? "open" : finding.status,
          gate,
        ),
      )
      .flatMap((finding) => manual.get(finding.id) ?? [finding.problem]),
  };
}

export async function findingSummary(tx: Queryable, versionId: string) {
  const exists = await tx.query(
    "select 1 from authoring_findings where workflow_version_id=$1 and reviewed limit 1",
    [versionId],
  );
  if (!exists.rows.length) return [];
  const view = await readFindings(tx, versionId);
  return view.findings
    .filter(
      (item) =>
        item.reviewed && !["verified", "not-applicable"].includes(item.status),
    )
    .map((item) => ({
      id: item.id,
      problem: item.problem,
      status: item.status,
      route: item.disposition?.route ?? null,
    }));
}
