import { DraftAssessment } from "../../components/DraftAssessment.js";
import { Alert, Button, Collapse, Input, Modal, Space, Table, Tag } from "antd";
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import type {
  AuthoringReadiness,
  AuthoringLaneOutput,
  AuthoringRepairTarget,
  AuthoringWaveId,
} from "@realityjunky/badger";
import type { AuthoringDraftingJob } from "../../api/drafting-jobs.js";
import {
  QuestionnaireError,
  questionnaireRequest,
} from "../../api/questionnaire.js";
import { AgentPromptButton } from "../../components/AgentPromptButton.js";
import { ReloadRecordsButton } from "../../components/ReloadRecordsButton.js";
import { StageReviewGuidance } from "../../components/StageReviewGuidance.js";
import { useI18n } from "../../i18n/I18nContext.js";
import { findingArea } from "./FindingDetails.js";
import { findingLabels } from "./findingLabels.js";

type LaneJob = AuthoringDraftingJob & {
  staged?: boolean;
  createdAt: string;
  decision: {
    decision?: {
      reason?: string;
      laneOutput?: NonNullable<AuthoringDraftingJob["result"]>["laneOutput"];
    };
    followUp?: StageFollowUp;
  } | null;
};

function reportResult(job: LaneJob) {
  const accepted =
    job.status === "accepted" && job.decision?.decision?.laneOutput;
  return accepted
    ? {
        laneOutput: accepted,
        nodeGuidance: undefined,
        packageReview: undefined,
      }
    : (job.review?.result ?? job.result);
}
type StageFollowUp = {
  stage: AuthoringRepairTarget["stage"] | null;
  targetId: string | null;
  planDraftId: string | null;
};

const stageLabels = {
  plan: "plan.title",
  sources: "workflow.sources",
  dossier: "dossier.title",
  proposal: "proposal.title",
} as const;

function followUpLocation(jobId: string, followUp: StageFollowUp) {
  const search = new URLSearchParams({ authoringFinding: jobId });
  if (followUp.planDraftId) search.set("planDraft", followUp.planDraftId);
  if (followUp.stage === "dossier" && followUp.targetId)
    search.set("dossierVersion", followUp.targetId);
  return { search: search.toString(), hash: followUp.stage ?? "package" };
}

type View = {
  mapped?: boolean;
  current: boolean;
  session?: import("@realityjunky/badger").AuthoringSessionProjection;
  receipts?: import("@realityjunky/badger").AuthoringOutputReceipt[];
  readiness: AuthoringReadiness;
  jobs: LaneJob[];
  planRepairs?: { id: string; status: string; wave: AuthoringWaveId }[];
  followUps: (StageFollowUp & {
    jobId: string;
    laneId: string;
    questionId: string | null;
    repairJobId: string | null;
  })[];
};
function LaneReportBody({
  output,
  mapped = false,
}: {
  output: AuthoringLaneOutput;
  mapped?: boolean;
}) {
  const { t, format, locale } = useI18n();
  const words = findingLabels[locale === "zh" ? "zh" : "en"];
  return (
    <>
      <Tag>{output.status}</Tag>
      <p>{output.summary}</p>
      {!!output.findings?.length && (
        <>
          <h4>{t("authoring.findings")}</h4>
          <ul className="gate-pins">
            {output.findings.map((finding, index) => (
              <li key={index}>
                <Tag>{t(`authoring.severity.${finding.severity}`)}</Tag>
                <span>
                  {words.area} ·{" "}
                  {findingArea(finding.disposition?.route, mapped, words)}
                </span>
                {finding.path && <code>{finding.path}</code>}
                <p>{finding.problem}</p>
                {finding.impact && <p>{finding.impact}</p>}
                {finding.claim && (
                  <p>
                    <code>{finding.claim}</code>
                  </p>
                )}
                {finding.evidence?.map((entry, i) => (
                  <p key={i}>{entry}</p>
                ))}
                <p>
                  {format("authoring.owner", {
                    owner:
                      finding.owner ??
                      (finding.evaluationCheck
                        ? t("stage.evaluation")
                        : t("authoring.engineer")),
                  })}
                </p>
                {finding.disposition && (
                  <p>
                    {t("mapping.findingTarget")}{" "}
                    <code>{finding.disposition.target}</code>
                  </p>
                )}
                {finding.disposition?.due && (
                  <p>
                    {t("mapping.evidenceDue")}{" "}
                    {t(`mapping.due.${finding.disposition.due}`)}
                  </p>
                )}
                {finding.fix && <p>{finding.fix}</p>}
                {finding.evaluationCheck && (
                  <Link to={{ hash: "evaluation" }}>
                    {format("authoring.evaluationCheck", {
                      check: finding.evaluationCheck,
                    })}
                  </Link>
                )}
              </li>
            ))}
          </ul>
        </>
      )}
      <Collapse
        items={[
          {
            key: "claims",
            label: t("authoring.claims"),
            children: (
              <ul>
                {output.claims?.map((claim) => (
                  <li key={claim.id}>
                    <strong>{claim.id}</strong> · {claim.status}
                    {claim.summary && <p>{claim.summary}</p>}
                    {claim.evidence?.map((entry, index) => (
                      <p key={index}>{entry}</p>
                    ))}
                  </li>
                ))}
              </ul>
            ),
          },
          ...(output.artifacts ?? []).map((artifact) => ({
            key: artifact.path,
            label: artifact.path,
            children: (
              <pre className="package-file-preview">{artifact.content}</pre>
            ),
          })),
          ...(output.review
            ? [
                {
                  key: "vote",
                  label: t("authoring.reviewVote"),
                  children: (
                    <pre className="package-file-preview">
                      {JSON.stringify(output.review, null, 2)}
                    </pre>
                  ),
                },
              ]
            : []),
        ]}
      />
      {output.action && (
        <Alert
          type="info"
          title={output.action.prompt}
          description={output.action.requirement}
        />
      )}
    </>
  );
}

export function WorkflowAuthoring({
  basePath,
  path,
  packageId,
  canManage,
  onChanged,
}: {
  basePath: string;
  path: string;
  packageId: string;
  canManage: boolean;
  onChanged(): void;
}) {
  const { t, format, locale } = useI18n();
  const navigate = useNavigate();
  const [view, setView] = useState<View | null>(null);
  const regenerationRequired =
    view?.readiness.recovery.regenerationRequired === true;
  const [failure, setFailure] = useState<string | null>(null);
  const [dialogFailure, setDialogFailure] = useState<{
    message: string;
    findings: { message: string }[];
  } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reload, setReload] = useState(0);
  const [review, setReview] = useState<LaneJob | null>(null);
  const reviewLane =
    view &&
    Object.values(view.readiness.lanes).find(
      (lane) => lane.id === review?.laneId,
    );
  const reviewFollowUp = view?.followUps.find(
    (item) => item.jobId === review?.id,
  );
  const canReviewSelected =
    canManage &&
    view?.current &&
    !regenerationRequired &&
    !review?.staged &&
    review?.status === "submitted";
  const canReviseSelected =
    canManage &&
    view?.current &&
    !regenerationRequired &&
    review?.status === "accepted" &&
    reviewLane &&
    reviewLane.status === "DONE_WITH_CONCERNS" &&
    !reviewLane.action?.target &&
    reviewLane.action?.kind !== "bug" &&
    !view.readiness.completedLanes.includes(reviewLane.id) &&
    !view.jobs.some(
      (job) =>
        job.laneId === reviewLane.id &&
        ["queued", "claimed", "submitted"].includes(job.status),
    ) &&
    view.readiness.records[reviewLane.id]?.revision !== undefined &&
    [...view.jobs]
      .reverse()
      .find((job) => job.laneId === reviewLane.id && job.status === "accepted")
      ?.id === review.id;
  const [reason, setReason] = useState("");
  const [decision, setDecision] = useState<{
    job: LaneJob;
    action: "accept" | "reject";
    body: object;
    confirmationHash: string;
    requestId: string;
  } | null>(null);
  const [assembly, setAssembly] = useState<{
    stateHash: string;
    revision: number;
    confirmationHash: string;
    requestId: string;
  } | null>(null);
  const request = <T,>(suffix: string, method = "GET", body?: object) =>
    questionnaireRequest<T>(basePath, `${path}${suffix}`, method, body);
  useEffect(() => {
    const controller = new AbortController();
    void questionnaireRequest<View>(
      basePath,
      `${path}/package/authoring`,
      "GET",
      undefined,
      controller.signal,
    ).then(
      (value) => {
        if (!controller.signal.aborted) setView(value);
      },
      (error: unknown) => {
        if (!controller.signal.aborted)
          setFailure(
            error instanceof Error ? error.message : t("package.failed"),
          );
      },
    );
    return () => controller.abort();
  }, [basePath, path, packageId, reload]);
  useEffect(() => {
    const timer = setInterval(() => setReload((r) => r + 1), 5000);
    return () => clearInterval(timer);
  }, []);
  async function run(action: () => Promise<void>, inDialog = false) {
    if (busy) return;
    setBusy(true);
    setFailure(null);
    setDialogFailure(null);
    try {
      await action();
    } catch (error) {
      const message =
        error instanceof Error ? error.message : t("package.failed");
      if (inDialog)
        setDialogFailure({
          message,
          findings: error instanceof QuestionnaireError ? error.findings : [],
        });
      else setFailure(message);
    } finally {
      setBusy(false);
    }
  }
  async function preview(job: LaneJob, action: "accept" | "reject") {
    const body = {
      revision: job.revision,
      ...(job.authoringTarget && { authoringTarget: job.authoringTarget }),
      ...(action === "accept"
        ? (job.review?.result ?? job.result)
        : { reason }),
    };
    const { preview } = await request<{
      preview: { confirmationHash: string };
    }>(
      `/drafting-jobs/${encodeURIComponent(job.id)}/${action}-preview`,
      "POST",
      body,
    );
    setDecision({
      job,
      action,
      body,
      confirmationHash: preview.confirmationHash,
      requestId: crypto.randomUUID(),
    });
  }
  const refresh = () => {
    setReload((r) => r + 1);
    onChanged();
  };
  const newestFirst = view?.jobs.slice().reverse() ?? [];
  const combinedJob = newestFirst.find(
    (job) =>
      job.combinedPackage &&
      job.status !== "cancelled" &&
      job.status !== "rejected",
  );
  const combined = !!combinedJob;
  const reuse = combinedJob?.prefixReuse;
  const canCopyPrompt = (job: LaneJob) =>
    canManage &&
    view?.current &&
    !regenerationRequired &&
    !job.staged &&
    ["submitted", "queued"].includes(job.status);
  const laneRows = view
    ? Object.values(view.readiness.lanes)
        .filter(
          (lane) =>
            !view.mapped ||
            lane.id === "workflow-entry" ||
            (lane.id === "skill-review" && !combined) ||
            view.jobs.some((job) => job.laneId === lane.id),
        )
        .map((lane) => {
          const jobs = newestFirst.filter((job) => job.laneId === lane.id);
          const job =
            jobs.find(({ status }) =>
              ["queued", "claimed", "submitted"].includes(status),
            ) ?? jobs[0];
          const record = view.readiness.records[lane.id];
          return {
            ...lane,
            job,
            earlierJobs: jobs.filter((entry) => entry.id !== job?.id),
            sessionRevision: record?.revision,
            queuedRepair:
              job?.status === "queued" &&
              view.followUps.some(({ repairJobId }) => repairJobId === job.id),
            repairRequirement: record?.action?.requirement,
            bug: record?.action?.kind === "bug" ? record.action : null,
          };
        })
    : [];
  const jobStatus = (status: LaneJob["status"]) =>
    status === "submitted"
      ? t("authoring.submitted")
      : t(`drafting.state.${status}`);
  const openReport = (job: LaneJob) => {
    setDialogFailure(null);
    setReview({ ...job, result: reportResult(job) });
    setReason("");
  };
  const target =
    decision?.action === "accept"
      ? decision.job.result?.laneOutput.action?.target
      : undefined;
  const dialogAlert = dialogFailure && (
    <Alert
      type="error"
      showIcon
      title={dialogFailure.message}
      description={
        dialogFailure.findings.length > 0 && (
          <ul>
            {dialogFailure.findings.map(({ message }, index) => (
              <li key={index}>{message}</li>
            ))}
          </ul>
        )
      }
    />
  );
  return (
    <section
      className="authoring-panel"
      aria-labelledby="authoring-title"
      data-testid="workflow-authoring"
    >
      <h3 id="authoring-title" className="sr-only">
        {t("authoring.title")}
      </h3>
      <div className="workflow-card-heading">
        <Space wrap>
          {canManage && view?.current && (
            <Button
              disabled={
                busy ||
                regenerationRequired ||
                (view.session?.status ?? view.readiness.status) === "assembled"
              }
              onClick={() =>
                void run(async () => {
                  await request("/package/authoring-jobs", "POST", {
                    confirmed: true,
                  });
                  refresh();
                })
              }
            >
              {t(view.mapped ? "mapping.jobs" : "authoring.request")}
            </Button>
          )}
          {canManage && view?.current && !view.mapped && (
            <Button
              type="primary"
              disabled={
                busy ||
                view.readiness.state !== "ready" ||
                (view.session?.status ?? view.readiness.status) === "assembled"
              }
              onClick={() =>
                void run(async () => {
                  const { preview } = await request<{
                    preview: Omit<NonNullable<typeof assembly>, "requestId">;
                  }>("/package/assemble-preview", "POST", {});
                  setAssembly({ ...preview, requestId: crypto.randomUUID() });
                })
              }
            >
              {t("authoring.assemble")}
            </Button>
          )}
          <ReloadRecordsButton disabled={busy} onClick={refresh} />
          <StageReviewGuidance stage="package" />
        </Space>
      </div>
      {regenerationRequired ? (
        <Alert type="info" showIcon title={t("authoring.regenerateHelp")} />
      ) : reuse ? (
        <Alert
          type="info"
          showIcon
          title={format("mapping.reusedHelp", {
            from: reuse.fromPrefix,
            to: reuse.toPrefix,
            count: reuse.nodeCount,
          })}
          description={
            <>
              {canCopyPrompt(combinedJob) && <p>{t("mapping.reusedPrompt")}</p>}
              {t("mapping.reusedSource")} <code>{reuse.packageHash}</code>
            </>
          }
        />
      ) : (
        <p className="muted">
          {t(
            combined
              ? "mapping.combinedHelp"
              : view?.mapped
                ? "mapping.handoff"
                : "authoring.help",
          )}
        </p>
      )}
      {failure && <Alert type="error" showIcon title={failure} />}
      {view && (
        <>
          <Tag>
            {(view.session?.status ?? view.readiness.status) === "assembled"
              ? t("authoring.assembled")
              : view.mapped
                ? t("mapping.packageWork")
                : `${view.readiness.completedLanes.length}/6`}
          </Tag>
          <Table
            className="authoring-lanes-table"
            size="small"
            rowKey="id"
            pagination={false}
            dataSource={laneRows}
            expandable={{
              rowExpandable: (lane) =>
                lane.sessionRevision !== undefined ||
                Boolean(lane.job?.decision?.decision?.reason) ||
                lane.earlierJobs.length > 0,
              expandedRowRender: (lane) => (
                <>
                  {lane.sessionRevision !== undefined && (
                    <dl className="gate-hashes">
                      <dt>{t("authoring.revision")}</dt>
                      <dd>{lane.sessionRevision}</dd>
                    </dl>
                  )}
                  {lane.job?.decision?.decision?.reason && (
                    <dl className="gate-hashes">
                      <dt>{t("authoring.reason")}</dt>
                      <dd>{lane.job.decision.decision.reason}</dd>
                    </dl>
                  )}
                  {lane.earlierJobs.length > 0 && (
                    <>
                      <h4>{t("authoring.earlierJobs")}</h4>
                      <ul className="gate-pins">
                        {lane.earlierJobs.map((job) => (
                          <li key={job.id}>
                            <Space wrap>
                              <Tag>{jobStatus(job.status)}</Tag>
                              <time dateTime={job.createdAt}>
                                {new Date(job.createdAt).toLocaleString(locale)}
                              </time>
                            </Space>
                            {job.decision?.decision?.reason && (
                              <p>{job.decision.decision.reason}</p>
                            )}
                            {reportResult(job) && (
                              <Button onClick={() => openReport(job)}>
                                {t("authoring.viewReport")}
                              </Button>
                            )}
                          </li>
                        ))}
                      </ul>
                    </>
                  )}
                </>
              ),
            }}
            columns={[
              {
                title: t(view.mapped ? "mapping.packageWork" : "package.lane"),
                dataIndex: "id",
                rowScope: "row",
                render: (id: string) =>
                  view.mapped && id === "workflow-entry"
                    ? t(
                        reuse
                          ? "mapping.reused"
                          : combined
                            ? "mapping.combined"
                            : "mapping.writer",
                      )
                    : view.mapped && id === "skill-review"
                      ? t("mapping.reviewer")
                      : id,
              },
              {
                title: t("authoring.status"),
                render: (_, lane) => (
                  <>
                    <Tag>{lane.status}</Tag>
                    {lane.status === "DONE_WITH_CONCERNS" && lane.summary && (
                      <p>{lane.summary}</p>
                    )}
                    {lane.blockers.length > 0 && (
                      <details>
                        <summary>{t("authoring.blockers")}</summary>
                        <ul>
                          {lane.blockers.map((b) => (
                            <li key={b}>{b}</li>
                          ))}
                        </ul>
                      </details>
                    )}
                  </>
                ),
              },
              {
                title: t("authoring.jobStatus"),
                render: (_, { job, queuedRepair, repairRequirement, bug }) => {
                  if (!job)
                    return (
                      <span className="muted">{t("authoring.noJob")}</span>
                    );
                  const result = reportResult(job);
                  const canCopy = canCopyPrompt(job);
                  return (
                    <Space orientation="vertical" size="small">
                      <Space wrap size={[4, 4]}>
                        <Tag>
                          {job.staged
                            ? t("mapping.staged")
                            : jobStatus(job.status)}
                        </Tag>
                        {job.kind === "review-vote" && (
                          <span>{t("authoring.reviewVote")}</span>
                        )}
                        {job.combinedPackage && result && (
                          <Tag>
                            {result.packageReview
                              ? t("authoring.reviewVote") +
                                " · " +
                                result.packageReview.status
                              : t("mapping.reviewPending")}
                          </Tag>
                        )}
                        {result &&
                          ["claimed", "submitted"].includes(job.status) && (
                            <span className="muted">
                              {result.nodeGuidance
                                ? format("mapping.writerOutcomes", {
                                    entry: result.laneOutput.status,
                                    nodes: result.nodeGuidance.status,
                                  })
                                : format("authoring.draftOutcome", {
                                    status: result.laneOutput.status,
                                  })}
                            </span>
                          )}
                      </Space>
                      {bug && (
                        <Alert
                          type="warning"
                          showIcon
                          title={
                            bug.area
                              ? format("authoring.badgerIssueArea", {
                                  area: t(`authoring.area.${bug.area}`),
                                })
                              : t("authoring.badgerBug")
                          }
                          description={
                            <>
                              <div>{bug.requirement}</div>
                              <div>{bug.prompt}</div>
                            </>
                          }
                        />
                      )}
                      {canManage && queuedRepair && (
                        <Alert
                          type="info"
                          showIcon
                          title={t("authoring.repairNeedsDispatch")}
                          description={
                            <>
                              {repairRequirement && (
                                <div>{repairRequirement}</div>
                              )}
                              <div>{t("authoring.dispatchRepairHelp")}</div>
                            </>
                          }
                        />
                      )}
                      {(canCopy || result) && (
                        <Space wrap>
                          {result && (
                            <Button onClick={() => openReport(job)}>
                              {t(
                                canManage &&
                                  view.current &&
                                  !regenerationRequired &&
                                  job.status === "submitted"
                                  ? "authoring.inspect"
                                  : "authoring.viewReport",
                              )}
                            </Button>
                          )}
                          {canCopy && (
                            <AgentPromptButton
                              key={job.id}
                              basePath={basePath}
                              path={`${path}/drafting-jobs/${job.id}/prompt`}
                            />
                          )}
                        </Space>
                      )}
                    </Space>
                  );
                },
              },
            ]}
          />
          {view.planRepairs?.map((repair) => (
            <Space key={repair.id} wrap>
              <Link
                to={{
                  search: new URLSearchParams({
                    planDraft: repair.id,
                  }).toString(),
                  hash: "plan",
                }}
              >
                {t(`plan.repair.${repair.wave}`)}
              </Link>
              <Tag>
                {t(
                  `drafting.state.${repair.status}` as "drafting.state.queued",
                )}
              </Tag>
              {canManage && ["queued", "submitted"].includes(repair.status) && (
                <AgentPromptButton
                  basePath={basePath}
                  path={path + "/drafting-jobs/" + repair.id + "/prompt"}
                />
              )}
            </Space>
          ))}
          {view.followUps.length > 0 && (
            <>
              <h4>{t("authoring.followUps")}</h4>
              <ul>
                {view.followUps.map((item) => (
                  <li key={item.jobId}>
                    {item.laneId}:{" "}
                    {item.stage === "plan" &&
                    !item.planDraftId &&
                    view.current ? (
                      t("plan.waitingReports")
                    ) : item.questionId ? (
                      <Link
                        to={`/questionnaire/questions/${encodeURIComponent(item.questionId)}`}
                      >
                        {t("authoring.question")}
                      </Link>
                    ) : item.stage ? (
                      <Link to={followUpLocation(item.jobId, item)}>
                        {item.planDraftId
                          ? t("authoring.openPlanDraft")
                          : format("authoring.openStageFinding", {
                              stage: t(stageLabels[item.stage]),
                            })}
                      </Link>
                    ) : (
                      <span>
                        {t("authoring.repair")} <code>{item.repairJobId}</code>
                      </span>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </>
      )}
      <Modal
        open={!!review}
        title={`${review?.prefixReuse ? t("mapping.reused") : review?.combinedPackage ? t("mapping.combined") : review?.result?.nodeGuidance ? t("mapping.writer") : (review?.laneId ?? "")} · ${t("authoring.report")}`}
        onCancel={() => {
          if (busy) return;
          setReview(null);
          setDialogFailure(null);
        }}
        footer={
          canReviewSelected ? (
            <Space>
              <Button
                disabled={busy || !reason.trim()}
                onClick={() =>
                  review && void run(() => preview(review, "reject"), true)
                }
              >
                {t("authoring.reject")}
              </Button>
              {review?.result?.nodeGuidance ? (
                <>
                  <AgentPromptButton
                    basePath={basePath}
                    path={`${path}/drafting-jobs/${encodeURIComponent(review.id)}/prompt`}
                  />
                  <Link
                    to={{
                      search:
                        "?" +
                        new URLSearchParams({
                          releaseTab: "package",
                          packageTab: "findings",
                          findingJob: review.id,
                        }),
                      hash: "release",
                    }}
                    onClick={() => setReview(null)}
                  >
                    {t("mapping.openWriterFindings")}
                  </Link>
                </>
              ) : (
                <Button
                  type="primary"
                  disabled={busy}
                  onClick={() =>
                    review && void run(() => preview(review, "accept"), true)
                  }
                >
                  {t("authoring.accept")}
                </Button>
              )}
            </Space>
          ) : canReviseSelected ? (
            <Button
              type="primary"
              loading={busy}
              onClick={() => {
                const revision =
                  view?.readiness.records[reviewLane.id]?.revision;
                void run(async () => {
                  await request("/package/authoring-jobs", "POST", {
                    confirmed: true,
                    lane: reviewLane.id,
                    authoringRevision: revision,
                  });
                  setReview(null);
                  refresh();
                }, true);
              }}
            >
              {t("authoring.requestRevision")}
            </Button>
          ) : null
        }
        width={860}
      >
        {!decision && dialogAlert}
        {canManage && review && (
          <DraftAssessment
            basePath={basePath}
            jobPath={path + "/drafting-jobs/" + encodeURIComponent(review.id)}
            revision={review.revision}
          />
        )}
        {canReviewSelected && review?.result?.nodeGuidance && (
          <Alert type="info" showIcon title={t("mapping.writerFollowUp")} />
        )}
        {review?.result &&
          (review.result.nodeGuidance ? (
            <>
              <section aria-label={t("mapping.entrySkill")}>
                <h4>{t("mapping.entrySkill")}</h4>
                <LaneReportBody output={review.result.laneOutput} mapped />
              </section>
              <section aria-label={t("mapping.nodeGuidance")}>
                <h4>{t("mapping.nodeGuidance")}</h4>
                <LaneReportBody output={review.result.nodeGuidance} mapped />
              </section>
              {review.result.packageReview && (
                <section aria-label={t("authoring.reviewVote")}>
                  <h4>{t("authoring.reviewVote")}</h4>
                  <LaneReportBody output={review.result.packageReview} mapped />
                </section>
              )}
            </>
          ) : (
            <LaneReportBody
              output={review.result.laneOutput}
              mapped={view?.mapped}
            />
          ))}
        {canReviseSelected && <p>{t("authoring.requestRevisionHelp")}</p>}
        {reviewFollowUp?.stage && (
          <Link
            to={followUpLocation(reviewFollowUp.jobId, reviewFollowUp)}
            onClick={() => setReview(null)}
          >
            {format("authoring.openStageFinding", {
              stage: t(stageLabels[reviewFollowUp.stage]),
            })}
          </Link>
        )}
        {canReviewSelected && (
          <>
            <label className="field-label" htmlFor="authoring-rejection-reason">
              {t("authoring.reason")}
            </label>
            <Input.TextArea
              id="authoring-rejection-reason"
              value={reason}
              onChange={(e) => setReason(e.target.value)}
              maxLength={8000}
            />
          </>
        )}
      </Modal>
      <Modal
        open={!!decision}
        title={t("authoring.confirmDecision")}
        confirmLoading={busy}
        okText={t(
          target?.stage === "plan"
            ? "authoring.confirmOpenPlan"
            : "authoring.confirm",
        )}
        onCancel={() => {
          if (busy) return;
          setDecision(null);
          setDialogFailure(null);
        }}
        onOk={() =>
          decision &&
          void run(async () => {
            const { job } = await request<{ job: LaneJob }>(
              `/drafting-jobs/${encodeURIComponent(decision.job.id)}/${decision.action}`,
              "POST",
              {
                ...decision.body,
                confirmed: true,
                confirmationHash: decision.confirmationHash,
                requestId: decision.requestId,
              },
            );
            setDecision(null);
            setReview(null);
            refresh();
            if (job.decision?.followUp)
              navigate(followUpLocation(job.id, job.decision.followUp));
          }, true)
        }
      >
        {dialogAlert}
        {target && (
          <p>
            {target.stage === "plan"
              ? t("authoring.confirmPlanDraftHelp")
              : format("authoring.confirmStageFindingHelp", {
                  stage: t(stageLabels[target.stage]),
                })}
          </p>
        )}
        {decision?.action === "accept" &&
          decision.job.result?.laneOutput.action?.kind === "bug" && (
            <p>{t("authoring.confirmBugHelp")}</p>
          )}
        <p>
          {decision?.job.laneId} ·{" "}
          {decision?.action === "accept"
            ? t("authoring.accept")
            : t("authoring.reject")}
        </p>
        {decision?.action === "accept" &&
          decision.job.result?.laneOutput.findings?.some(
            (finding) => finding.evaluationCheck,
          ) && <p>{t("authoring.evaluationConfirm")}</p>}
        <code>{decision?.confirmationHash}</code>
      </Modal>
      <Modal
        open={!!assembly}
        title={t("authoring.confirmAssembly")}
        confirmLoading={busy}
        okText={t("authoring.confirm")}
        onCancel={() => {
          if (busy) return;
          setAssembly(null);
          setDialogFailure(null);
        }}
        onOk={() =>
          assembly &&
          void run(async () => {
            await request("/package/assemble", "POST", {
              confirmed: true,
              confirmationHash: assembly.confirmationHash,
              requestId: assembly.requestId,
            });
            setAssembly(null);
            refresh();
          }, true)
        }
      >
        {dialogAlert}
        <p>{t("authoring.assemblyHelp")}</p>
        <dl className="gate-hashes">
          <dt>{t("authoring.revision")}</dt>
          <dd>{assembly?.revision}</dd>
          <dt>{t("proposal.currentState")}</dt>
          <dd>
            <code>{assembly?.stateHash}</code>
          </dd>
        </dl>
      </Modal>
    </section>
  );
}
