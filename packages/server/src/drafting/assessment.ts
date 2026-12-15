import { canonicalHash, isRunVerification } from "@realityjunky/badger";
import type { Queryable } from "../database/database.js";
import {
  findingQuestion,
  reportObservations,
  mappedOutputReady,
  packageOutputs,
  reviewTarget,
} from "./report.js";
import { findingGate, readFindings } from "../findings.js";
import type { BlobStore } from "../skills/blobs.js";
import { RequestError } from "../http/errors.js";
import { readAssemblyFindings, validateLaneResult } from "../authoring.js";
import {
  jobDecisionPreview,
  type DraftingActor,
  type DraftingJobRow,
} from "./jobs.js";

const mapDirections = [
  "inspect workflow map",
  "revise working map",
  "give an instruction",
];
const directions: Record<string, string[]> = {
  question: [
    "answer in this chat",
    "request a recommendation",
    "defer to Questionnaire",
  ],
  sources: [
    "Use skill_effect_reviews to inspect the current pinned versions and skip confirmed declarations",
    "Use edit_skill_effect_review to preview recommendations and save the changes the Engineer chooses here",
    "Use handoff_skill_effect_reviews for one personal confirmation per uploader, or edit_skill_files for a change to the source bytes",
    "give an instruction",
  ],
  plan: mapDirections,
  dossier: mapDirections,
  lane: [
    "Use respond_to_finding with revise-lane to queue the owning lane revision here (implement works on older connections)",
    "give an instruction",
  ],
  implementation: [
    "prepare a scoped file change",
    "check the implementation",
    "give an instruction",
  ],
};

export async function assessDraft(
  tx: Queryable,
  job: DraftingJobRow,
  actor: DraftingActor,
  blobs: BlobStore,
) {
  const result = job.review_result ?? job.result;
  const resultHash = job.review_hash ?? job.result_hash;
  const draft = result && "laneOutput" in result ? result : null;
  const outputs = draft ? packageOutputs(draft) : [];
  const combined = !!job.context_bundle.authoring?.packageReview;
  const mapped = !!job.context_bundle.authoring?.mapped;
  const view =
    outputs.length || job.context_bundle.findingWork
      ? await readFindings(tx, job.workflow_version_id)
      : null;
  const blockers: string[] = [];
  const lanes = outputs.map((output) => {
    if (mapped && !mappedOutputReady(output))
      blockers.push(`${output.lane}: ${output.summary ?? output.status}`);
    return {
      lane: output.lane,
      status: output.status,
      summary: output.summary,
      action: output.action,
    };
  });
  const observations = reportObservations(outputs);
  const indexedHash = draft ? canonicalHash(draft) : null;
  const seen = new Set<string>();
  const reported = observations.map(({ finding, lane }, ordinal) => {
    const observationId = canonicalHash({
      job: job.id,
      result: indexedHash,
      ordinal,
    });
    const observation = view?.observations.find(
      (entry) => entry.id === observationId,
    );
    const ids = observation?.finding_ids ?? [];
    const record = view?.findings.find(
      (candidate) => ids.includes(candidate.id) && !candidate.dismissal,
    );
    const disposition = record?.reviewed
      ? record.disposition
      : finding.disposition;
    const route = disposition?.route;
    const dueDuringRun = isRunVerification(disposition);
    const sourcePin =
      route === "sources" && disposition
        ? view?.pins.find(
            (pin) =>
              disposition.target === pin.id + "@" + pin.hash ||
              (!disposition.target.includes("@") &&
                disposition.sourceSkillId === pin.id),
          )
        : undefined;
    const text = findingQuestion(disposition?.acceptance ?? finding.problem, [
      finding.fix,
      finding.problem,
    ]);
    const conversation =
      view?.conversation.filter(
        (entry) =>
          record &&
          entry.findingId === record.id &&
          entry.workRevision === record.work_revision &&
          (entry.action === "instruct" ||
            entry.observationId === observationId ||
            entry.question === text),
      ) ?? [];
    const reply = conversation
      .filter((entry) => entry.action === "answer" || entry.action === "defer")
      .at(-1);
    const question = route === "question" ? text : undefined;
    const formal = view?.questions.find(
      (questionRecord) =>
        questionRecord.findingId === record?.id &&
        questionRecord.workRevision === record?.work_revision,
    );
    return {
      ordinal: ordinal + 1,
      observationId,
      findingId: record?.id,
      lane,
      severity: finding.severity,
      problem: finding.problem,
      suggestion: finding.fix,
      route: route ?? "unassigned",
      trackingStatus: record?.status,
      workRevision: record?.work_revision,
      targetHash: record?.subjectHash,
      target: disposition?.target,
      ...(sourcePin && {
        skillReview: {
          tool: "skill_effect_reviews",
          workflowId: job.context_bundle.workflow.id,
          versionId: job.workflow_version_id,
          skillId: sourcePin.id,
          hash: sourcePin.hash,
        },
      }),
      evidenceDue: disposition?.due,
      authority: disposition?.authority,
      expected: disposition?.acceptance,
      evidence: finding.evidence,
      question,
      choices: dueDuringRun
        ? []
        : (directions[route ?? ""] ?? [
            "revise the draft",
            "give an instruction",
          ]),
      interaction: question
        ? formal
          ? "questionnaire"
          : reply?.action === "defer"
            ? "manual"
            : reply?.action === "answer"
              ? "answered"
              : "ask-in-chat"
        : dueDuringRun
          ? "verify-during-run"
          : "discuss-in-chat",
      ...(formal && {
        questionId: formal.questionId,
        questionState: formal.state,
      }),
      conversation,
      work: view?.work
        .filter((work) => ids.some((id) => work.finding_ids.includes(id)))
        .map((work) => ({
          id: work.id,
          kind: work.kind,
          status: work.status,
          revision: work.revision,
        })),
    };
  });
  const findings = reported.filter((item) => {
    const key = canonicalHash({
      ...observations[item.ordinal - 1],
      findingId: item.findingId,
      conversation: item.conversation,
      interaction: item.interaction,
    });
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
  const pendingManual =
    view?.manualQuestions.filter((item) => item.jobId === job.id) ?? [];
  if (mapped && pendingManual.length)
    blockers.push(
      ...pendingManual.map(
        (item) => "Awaiting manual Questionnaire decision: " + item.question,
      ),
    );
  const editable = ["submitted", "claimed"].includes(job.status) && !job.staged;
  if (result && editable) {
    if ("implementation" in result && result.implementation.missing)
      blockers.push(result.implementation.missing);
    if ("verification" in result && result.verification.outcome !== "passed")
      blockers.push(
        `Verification ${result.verification.outcome}. ${result.verification.evidence}`,
      );
    if (job.reconciliationHeadId || job.waveReportsOpen)
      blockers.push(
        "The Plan or a source report changed. Read the current review before handoff.",
      );
    if (
      mapped &&
      (job.kind === "review-vote" || job.context_bundle.authoring?.companion)
    ) {
      try {
        validateLaneResult(job, result);
      } catch (error) {
        if (!(error instanceof RequestError) || error.status !== 400)
          throw error;
        const findings = error.details?.findings;
        blockers.push(
          ...(Array.isArray(findings) ? findings.map(String) : [error.message]),
        );
      }
    }
    if (mapped && (job.kind === "review-vote" || combined)) {
      blockers.push(...(await readAssemblyFindings(tx, job)));
      blockers.push(
        ...(await findingGate(tx, job.workflow_version_id, "assembly"))
          .blockers,
      );
    }
    if (!mapped) {
      try {
        await jobDecisionPreview(tx, actor, job, "accept", blobs, result);
      } catch (error) {
        if (!(error instanceof RequestError) || error.status >= 500)
          throw error;
        blockers.push(error.message);
      }
    }
  }
  const inChat = findings.filter((item) => item.interaction === "ask-in-chat");
  if (combined && inChat.length)
    blockers.push(...inChat.map((item) => item.question!));
  const fileSaveReceipt =
    job.kind === "implement-finding" && resultHash
      ? (
          await tx.query<{ response: { paths: string[]; resultHash: string } }>(
            "select response from finding_requests where workflow_version_id=$1 and response->>'action'='save-working-files' and response->>'jobId'=$2 and response->>'resultHash'=$3 limit 1",
            [job.workflow_version_id, job.id, resultHash],
          )
        ).rows[0]?.response
      : undefined;
  const summary = {
    findings: findings.length,
    questions: inChat.map((item) => ({
      item: item.ordinal,
      question: item.question,
    })),
    manual: pendingManual.length,
  };
  let state: string;
  if (fileSaveReceipt) state = "working-files-saved";
  else if (job.status === "cancelled") state = "superseded";
  else if (job.staged) state = "staged";
  else if (job.status === "accepted" || job.status === "rejected")
    state = job.status;
  else if (!result) state = "draft-needed";
  else if (blockers.length) state = "blocked";
  else if (combined && !draft?.packageReview) state = "review-needed";
  else
    state =
      job.status === "submitted" ? "awaiting-review" : "ready-for-handoff";
  const relatedJobs =
    job.context_bundle.authoring?.mapped &&
    (job.staged || job.status === "cancelled")
      ? (
          await tx.query<{
            jobId: string;
            kind: string;
            status: string;
            revision: number;
            candidateId: string;
          }>(
            `select j.id as "jobId",j.kind,j.status,j.revision,j.package_id as "candidateId" from drafting_jobs j join workflow_packages p on p.id=j.package_id where j.workflow_version_id=$1 and j.id<>$2 and p.invalidated_at is null and j.deleted_at is null and j.status in ('queued','claimed','submitted','accepted') order by j.created_at,j.id`,
            [job.workflow_version_id, job.id],
          )
        ).rows
      : [];
  const assessment = {
    summary,
    ...(job.prefix_reuse && { prefixReuse: job.prefix_reuse }),
    ...(combined &&
      draft && { reviewedDraftHash: reviewTarget(job.context_hash, draft) }),
    relatedJobs,
    ...(fileSaveReceipt && { workingFiles: fileSaveReceipt }),
    ...(view && {
      currentPackageId: view.packageId,
      protocolHash: view.protocolHash,
    }),
    jobId: job.id,
    kind: job.kind,
    jobStatus: job.status,
    revision: job.revision,
    resultHash,
    contextHash: job.context_hash,
    state,
    lanes,
    blockers,
    findings,
    manualQuestions: pendingManual,
    ...(job.repair_feedback && { feedback: job.repair_feedback }),
    ...(view &&
      job.context_bundle.findingWork && { sourceRevision: view.hash }),
    ...(result && !outputs.length && { draft: result }),
    ...(job.context_bundle.findingWork && {
      assignment: job.context_bundle.findingWork.tasks,
    }),
    ...(job.decision ? { decision: job.decision } : {}),
  };
  return { ...assessment, assessmentHash: canonicalHash(assessment) };
}
