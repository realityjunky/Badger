import { DraftAssessment } from "../../components/DraftAssessment.js";
import {
  Alert,
  Button,
  Checkbox,
  Form,
  Input,
  List,
  Modal,
  Select,
  Space,
  Spin,
  Tag,
} from "antd";
import { useCallback, useEffect, useId, useState } from "react";
import type { FindingDisposition, FindingRoute } from "@realityjunky/badger";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { questionnaireRequest } from "../../api/questionnaire.js";
import { previewUpload, uploadVersion } from "../../api/skills.js";
import { AgentPromptButton } from "../../components/AgentPromptButton.js";
import { useI18n } from "../../i18n/I18nContext.js";

import {
  findingLabels,
  type Finding,
  type FindingQuestion,
  type Work,
  type View,
} from "./findingLabels.js";
import {
  FindingReports,
  FindingWorkResult,
  findingArea,
  nextStep,
  jobName,
  jobStatus,
  sourceLane,
} from "./FindingDetails.js";
import { skillVersionPath } from "../skills/versionDisplay.js";
import { documentationSearch } from "../../documentation/sections.js";
const routes: FindingRoute[] = [
  "implementation",
  "verification",
  "plan",
  "lane",
  "question",
  "sources",
  "dossier",
  "proposal",
  "badger",
];

export function WorkflowFindings({
  basePath,
  path,
  onChanged,
  mapped = false,
}: {
  mapped?: boolean;
  basePath: string;
  path: string;
  onChanged(): void;
}) {
  const { locale, t } = useI18n(),
    words = findingLabels[locale === "zh" ? "zh" : "en"];
  const [view, setView] = useState<View | null>(null),
    [failure, setFailure] = useState(""),
    [busy, setBusy] = useState(false);
  const [observationIds, setObservations] = useState<string[]>([]),
    [findingIds, setSelected] = useState<string[]>([]);
  const [waiting, setWaiting] = useState<string[]>([]);
  const [jobReceipt, setJobReceipt] = useState<string[]>([]);
  const [message, setMessage] = useState("");
  const [showEarlier, setShowEarlier] = useState(false);
  const [areaFilter, setAreaFilter] = useState<string>("all");
  const [questionDraft, setQuestionDraft] = useState<
    (FindingQuestion & { findingId: string }) | null
  >(null);
  const [cancelJob, setCancelJob] = useState<Work | null>(null);
  const [editing, setEditing] = useState(false),
    [existing, setExisting] = useState<string | undefined>();
  const [review, setReview] = useState<Work | null>(null),
    [reason, setReason] = useState(""),
    [explain, setExplain] = useState<{
      id: string;
      action: "dismiss" | "reopen";
    } | null>(null);
  const [confirmation, setConfirmation] = useState<{
    preview: { confirmationHash: string };
    requestId: string;
  } | null>(null);
  const [form] = Form.useForm<FindingDisposition>();
  const route = Form.useWatch("route", form);
  const location = useLocation();
  const navigate = useNavigate();
  const query = new URLSearchParams(location.search);
  const requestedId = query.get("finding");
  const writerJob = query.get("findingJob");
  const listId = useId();
  useEffect(() => {
    if (requestedId && view?.findings.some((item) => item.id === requestedId))
      document
        .getElementById(listId + "-" + requestedId)
        ?.scrollIntoView({ block: "nearest" });
  }, [listId, requestedId, view?.hash]);
  const [signed, setSigned] = useState(false);
  const [supersede, setSupersede] = useState<string | null>(null);
  const [adoption, setAdoption] = useState<Work | null>(null);
  const url = path + "/package/findings";
  const refresh = useCallback(
    async (signal?: AbortSignal) => {
      const next = await questionnaireRequest<View>(
        basePath,
        url,
        "GET",
        undefined,
        signal,
      );
      if (!signal?.aborted) setView(next);
    },
    [basePath, url],
  );
  useEffect(() => {
    const controller = new AbortController();
    void refresh(controller.signal).catch((error) => {
      if (!controller.signal.aborted) setFailure(String(error));
    });
    return () => controller.abort();
  }, [refresh]);
  async function perform(operation: () => Promise<void>) {
    if (busy) return;
    setFailure("");
    setBusy(true);
    setMessage("");
    setJobReceipt([]);
    try {
      await operation();
      await refresh();
    } catch (error) {
      setFailure(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }
  async function command(args: Record<string, unknown>) {
    return questionnaireRequest<{
      jobIds?: string[];
      roundId?: string;
      questionId?: string;
      waiting?: { findingId: string; reason: string }[];
    }>(basePath, url, "POST", {
      ...args,
      confirmed: true,
      hash: view?.hash,
      requestId: crypto.randomUUID(),
    });
  }
  function toggle(values: string[], id: string, checked: boolean) {
    return checked
      ? [...new Set([...values, id])]
      : values.filter((value) => value !== id);
  }
  function edit(item: Finding) {
    const supporting =
      view?.observations.filter(
        (report) => report.current && report.finding_ids.includes(item.id),
      ) ?? [];
    const prior = item.disposition;
    form.resetFields();
    setSigned(!!prior?.verifier);
    form.setFieldsValue(
      prior ?? {
        subject: item.problem.slice(0, 200),
        route: "implementation",
        target: "",
        acceptance: supporting[0]?.finding.fix ?? "",
        authority: supporting[0]?.finding.evidence?.[0] ?? "",
      },
    );
    setObservations(supporting.map((report) => report.id));
    setExisting(item.id);
    setEditing(true);
  }
  const observations = view?.observations ?? [];
  const reportsByFinding = new Map<string, typeof observations>();
  for (const report of observations) {
    for (const id of report.finding_ids) {
      const list = reportsByFinding.get(id);
      if (list) list.push(report);
      else reportsByFinding.set(id, [report]);
    }
  }
  const reportsFor = (item: Finding) => reportsByFinding.get(item.id) ?? [];
  const scopedFindings = (view?.findings ?? [])
    .filter((item) => {
      const reports = reportsFor(item);
      if (writerJob)
        return reports.some((report) => report.job_id === writerJob);
      if (
        item.id === requestedId ||
        item.reviewed ||
        view?.manualQuestions?.some((entry) => entry.findingId === item.id)
      )
        return true;
      return (
        reports.some(
          (report) =>
            report.current &&
            (showEarlier ||
              !view?.packageId ||
              report.package_id === view.packageId),
        ) ||
        (showEarlier && reports.length > 0)
      );
    })
    .sort((left, right) => {
      const reference = (item: Finding) =>
        reportsFor(item).find(
          (report) =>
            report.current &&
            (writerJob
              ? report.job_id === writerJob
              : report.package_id === view?.packageId),
        ) ?? reportsFor(item)[0];
      const leftReport = reference(left),
        rightReport = reference(right);
      if (!leftReport || !rightReport)
        return Number(!leftReport) - Number(!rightReport);
      return (
        Number(rightReport.package_id === view?.packageId) -
          Number(leftReport.package_id === view?.packageId) ||
        leftReport.job_id.localeCompare(rightReport.job_id) ||
        leftReport.ordinal - rightReport.ordinal
      );
    });
  const areaOptions = new Map<string, number>();
  for (const finding of scopedFindings) {
    const area = finding.disposition?.route ?? "unassigned";
    areaOptions.set(area, (areaOptions.get(area) ?? 0) + 1);
  }
  const visibleFindings = scopedFindings.filter(
    (finding) =>
      areaFilter === "all" ||
      (finding.disposition?.route ?? "unassigned") === areaFilter,
  );
  const currentFindings = (view?.findings ?? []).filter(
    (item) =>
      item.reviewed || reportsFor(item).some((report) => report.current),
  );
  const selected = visibleFindings.filter((item) =>
    findingIds.includes(item.id),
  );
  const work = (view?.work ?? []).filter(
    (job) =>
      !writerJob ||
      job.finding_ids.some((id) =>
        scopedFindings.some((item) => item.id === id),
      ),
  );
  const newFindings = visibleFindings.filter(
    (item) =>
      !item.reviewed && reportsFor(item).some((report) => report.current),
  );
  const activeIds = selected
    .filter(
      (item) =>
        !item.dismissal && reportsFor(item).some((report) => report.current),
    )
    .map((item) => item.id);
  const groupIds = selected.length
    ? activeIds
    : newFindings.map((item) => item.id);
  const actionScope = selected.length ? selected : visibleFindings;
  const ready = actionScope.filter(
    (item) =>
      item.reviewed &&
      !item.dismissal &&
      (item.status === "open" || item.status === "recheck") &&
      item.disposition &&
      ["implementation", "verification", "plan", "lane"].includes(
        item.disposition.route,
      ) &&
      !(mapped && item.disposition.route === "plan"),
  );
  const verifiable = actionScope.filter(
    (item) =>
      item.reviewed &&
      !item.dismissal &&
      item.subjectHash &&
      item.disposition?.route !== "badger" &&
      (["awaiting-evidence", "recheck"].includes(item.status) ||
        (item.status === "open" &&
          (item.disposition?.route === "verification" || selected.length > 0))),
  );
  const allFindingsQuery = new URLSearchParams(location.search);
  allFindingsQuery.delete("findingJob");
  const dispatch = (ids: string[], kind?: string) =>
    perform(async () => {
      const result = await command({
        action: "dispatch",
        kind,
        findingIds: ids,
      });
      setWaiting(result.waiting?.map((item) => item.reason) ?? []);
      setJobReceipt(result.jobIds ?? []);
      setSelected(result.waiting?.map((item) => item.findingId) ?? []);
    });
  const questionLink = (id: string) =>
    "/questionnaire/questions/" + encodeURIComponent(id);
  async function saveQuestionDraft() {
    if (!questionDraft) return;
    const draft = await command({
      action: "ask-expert",
      findingId: questionDraft.findingId,
      manualId: questionDraft.manualId,
      observationId: questionDraft.observationId,
    });
    setQuestionDraft(null);
    if (draft.questionId) navigate(questionLink(draft.questionId));
  }
  const activeJobs = work.filter((job) =>
    ["queued", "claimed", "submitted"].includes(job.status),
  );
  const pastJobs = work.filter((job) => !activeJobs.includes(job));
  const followJobs =
    activeJobs.some((job) => job.status !== "submitted") &&
    !busy &&
    !review &&
    !editing &&
    !questionDraft &&
    !cancelJob;
  useEffect(() => {
    if (!followJobs) return;
    let controller: AbortController | undefined;
    const timer = window.setInterval(() => {
      if (document.hidden) return;
      controller?.abort();
      controller = new AbortController();
      void refresh(controller.signal).catch(() => {});
    }, 5000);
    return () => {
      window.clearInterval(timer);
      controller?.abort();
    };
  }, [followJobs, refresh]);
  function renderJob(job: Work) {
    return (
      <li key={job.id} id={listId + "-job-" + job.id} className="finding-job">
        <div>
          <strong>{jobName(job.kind, words)}</strong>{" "}
          <Tag>{jobStatus(job.status, words)}</Tag>
        </div>
        {job.status === "queued" && <p>{words.queuedHelp}</p>}
        {job.status === "claimed" && <p>{words.claimedHelp}</p>}
        {job.status === "submitted" && <p>{words.submittedHelp}</p>}
        <details>
          <summary>
            {words.related} ({job.finding_ids.length})
          </summary>
          <ul>
            {job.finding_ids.map((id) => (
              <li key={id}>
                {view?.findings.find((item) => item.id === id)?.problem ?? id}
              </li>
            ))}
          </ul>
          <small>
            {words.jobId} · <code>{job.id}</code>
          </small>
        </details>
        <Space wrap>
          {["queued", "submitted"].includes(job.status) && (
            <AgentPromptButton
              basePath={basePath}
              path={path + "/drafting-jobs/" + job.id + "/prompt"}
            />
          )}
          {job.kind === "draft-dispositions" && job.status === "queued" && (
            <Button disabled={busy} onClick={() => setCancelJob(job)}>
              {words.cancelJob}
            </Button>
          )}
          {job.source_candidate &&
            view?.pins.some(
              (pin) =>
                pin.id === job.source_candidate!.skillId &&
                pin.hash === job.source_candidate!.hash,
            ) && (
              <Button onClick={() => setAdoption(job)}>
                {words.adoptSource}
              </Button>
            )}
          {job.result &&
            (job.kind === "draft-plan" ? (
              <Link to={{ search: "?planDraft=" + job.id, hash: "plan" }}>
                {words.review}
              </Link>
            ) : (
              <Button onClick={() => inspect(job)}>{words.review}</Button>
            ))}
        </Space>
      </li>
    );
  }
  const inspect = (job: Work) => {
    setReview(job);
    setConfirmation(null);
    setReason("");
  };
  const reviewPath = review ? path + "/drafting-jobs/" + review.id : "";
  async function adoptSource() {
    const candidate = adoption?.source_candidate;
    if (!candidate || !adoption?.result) return;
    const implementation = adoption.result.implementation as {
      changes: { path: string; content: string | null }[];
    };
    const changes = implementation.changes.map((change) => {
      if (change.content === null) return change;
      let binary = "";
      for (const byte of new TextEncoder().encode(change.content))
        binary += String.fromCharCode(byte);
      return { path: change.path, content: btoa(binary) };
    });
    const edit = { baseHash: candidate.hash, changes };
    const { preview } = await previewUpload(basePath, candidate.skillId, edit);
    if (preview.hash !== candidate.candidateHash)
      throw new Error("The Skill preview differs from the reviewed patch.");
    await uploadVersion(
      basePath,
      candidate.skillId,
      edit,
      preview.hash,
      preview.confirmationHash,
    );
    await questionnaireRequest(basePath, path + "/pins", "POST", {
      skillId: candidate.skillId,
      hash: preview.hash,
      purpose: candidate.purpose,
      revision: candidate.revision,
    });
    setAdoption(null);
    onChanged();
  }
  async function accept() {
    if (!review?.result) return;
    const body = { ...review.result, revision: review.revision };
    if (!confirmation) {
      const result = await questionnaireRequest<{
        preview: { confirmationHash: string };
      }>(basePath, reviewPath + "/accept-preview", "POST", body);
      setConfirmation({ ...result, requestId: crypto.randomUUID() });
      return;
    }
    await questionnaireRequest(basePath, reviewPath + "/accept", "POST", {
      ...body,
      confirmed: true,
      confirmationHash: confirmation.preview.confirmationHash,
      requestId: confirmation.requestId,
    });
    setReview(null);
    onChanged();
  }
  if (!view && !failure) return <Spin />;
  return (
    <section className="package-findings" aria-label={words.findings}>
      {writerJob && (
        <p>
          {words.writerFindings} ·{" "}
          <Link
            to={{ search: allFindingsQuery.toString(), hash: location.hash }}
          >
            {words.allFindings}
          </Link>
        </p>
      )}
      {!!waiting.length && (
        <Alert
          type="info"
          showIcon
          message={waiting.join(" · ")}
          closable
          onClose={() => setWaiting([])}
        />
      )}
      {failure && (
        <Alert
          type="error"
          showIcon
          message={failure}
          onClose={() => setFailure("")}
          closable
        />
      )}
      {message && <p role="status">{message}</p>}
      {!!jobReceipt.length && (
        <div role="status">
          <strong>{words.jobFeedback}</strong>
          <ul>
            {jobReceipt.map((id) => {
              const job = view?.work.find((entry) => entry.id === id);
              return (
                <li key={id}>
                  <button
                    className="quiet-link"
                    onClick={() =>
                      document
                        .getElementById(listId + "-job-" + id)
                        ?.scrollIntoView({ block: "center" })
                    }
                  >
                    {job ? jobName(job.kind, words) : words.viewJob} ·{" "}
                    {job ? jobStatus(job.status, words) : id}
                  </button>
                </li>
              );
            })}
          </ul>
        </div>
      )}
      <div className="finding-toolbar">
        {!!scopedFindings.length && (
          <div className="finding-scope">
            <label htmlFor={listId + "-area"}>{words.area}</label>
            <Select
              id={listId + "-area"}
              aria-label={words.area}
              value={areaFilter}
              onChange={(value) => {
                setAreaFilter(value);
                setSelected([]);
              }}
              options={[
                {
                  value: "all",
                  label: words.allAreas + " (" + scopedFindings.length + ")",
                },
                ...Array.from(areaOptions, ([value, count]) => ({
                  value,
                  label:
                    findingArea(
                      value === "unassigned"
                        ? undefined
                        : (value as FindingRoute),
                      mapped,
                      words,
                    ) +
                    " (" +
                    count +
                    ")",
                })),
              ]}
            />
          </div>
        )}
        <Space wrap>
          <Button
            type="primary"
            disabled={busy || !groupIds.length}
            onClick={() => void dispatch(groupIds, "draft-dispositions")}
          >
            {words.draft} ({groupIds.length})
          </Button>
          <Button
            disabled={busy || !ready.length}
            onClick={() => void dispatch(ready.map((item) => item.id))}
          >
            {words.dispatch} ({ready.length})
          </Button>
          <Button
            disabled={busy || !verifiable.length}
            onClick={() =>
              void dispatch(
                verifiable.map((item) => item.id),
                "verify-finding",
              )
            }
          >
            {words.verify} ({verifiable.length})
          </Button>
          <Button disabled={busy} onClick={() => void perform(async () => {})}>
            {words.refresh}
          </Button>
          <Link
            to={{
              search: documentationSearch(
                location.search,
                "workflows/authoring-findings",
              ),
              hash: location.hash,
            }}
          >
            {words.info}
          </Link>
        </Space>
        <p className="muted">
          {selected.length
            ? words.selection + " · " + selected.length
            : words.groupHelp}
        </p>
        {!writerJob && view?.packageId && (
          <Checkbox
            checked={showEarlier}
            onChange={(event) => {
              setShowEarlier(event.target.checked);
              setSelected([]);
            }}
          >
            {words.moreReports}
          </Checkbox>
        )}
      </div>
      {view && (
        <>
          {activeJobs.length > 0 && (
            <section aria-label={words.work}>
              <h4>{words.work}</h4>
              <ul className="finding-jobs">{activeJobs.map(renderJob)}</ul>
            </section>
          )}
          {!writerJob &&
            view.existingRepairs?.map((job) => (
              <Space key={job.id} wrap>
                <Link to={{ search: "?planDraft=" + job.id, hash: "#plan" }}>
                  {words.repair}
                </Link>
                <Tag>{job.status}</Tag>
                <Button
                  disabled={busy || job.status === "claimed"}
                  size="small"
                  onClick={() => setSupersede(job.id)}
                >
                  {words.replace}
                </Button>
              </Space>
            ))}
          <List
            size="small"
            locale={{ emptyText: words.emptyBuild }}
            dataSource={visibleFindings}
            renderItem={(item) => {
              const reports = reportsFor(item),
                route = item.disposition?.route;
              const current =
                reports.some((report) => report.current) ||
                !!view.manualQuestions?.some(
                  (entry) => entry.findingId === item.id,
                );
              const here = reports.some(
                (report) => report.package_id === view.packageId,
              );
              const choices = item.questionChoices ?? [];
              const title = item.disposition?.subject ?? item.problem;
              const area = findingArea(route, mapped, words);
              const sourcePin =
                route === "sources"
                  ? view.pins.find(
                      (pin) =>
                        item.disposition?.target === pin.id + "@" + pin.hash ||
                        (item.disposition?.sourceSkillId === pin.id &&
                          !item.disposition.target.includes("@")),
                    )
                  : undefined;
              const stage =
                route === "sources"
                  ? { key: "sources", label: words.sourceAction }
                  : route === "dossier"
                    ? { key: "dossier", label: words.evidenceAction }
                    : route === "proposal"
                      ? { key: "proposal", label: words.proposalAction }
                      : null;
              return (
                <List.Item id={listId + "-" + item.id}>
                  <article className="finding-card" aria-label={title}>
                    <div className="finding-heading">
                      <Checkbox
                        checked={findingIds.includes(item.id)}
                        disabled={!!item.dismissal || !current}
                        onChange={(event) =>
                          setSelected(
                            toggle(findingIds, item.id, event.target.checked),
                          )
                        }
                      >
                        <strong>{title}</strong>
                      </Checkbox>
                      <Tag>{words[item.status]}</Tag>
                      {!here && view.packageId && (
                        <Tag>{words.earlierBuild}</Tag>
                      )}
                    </div>
                    {!!reports.length && (
                      <small className="muted">
                        {words.reportedBy} ·{" "}
                        {[
                          ...new Set(
                            reports.map((report) =>
                              sourceLane(report.lane, words),
                            ),
                          ),
                        ].join(", ")}
                        {reports.length === 1 &&
                          " · " + words.item + " " + (reports[0].ordinal + 1)}
                      </small>
                    )}
                    <dl className="finding-facts">
                      {item.problem !== title && (
                        <>
                          <dt>{words.what}</dt>
                          <dd>{item.problem}</dd>
                        </>
                      )}
                      <dt>{words.area}</dt>
                      <dd>{area}</dd>
                      <dt>{words.next}</dt>
                      <dd>
                        {item.dismissal
                          ? item.dismissal
                          : item.status === "verified"
                            ? words.whyDone
                            : nextStep(route, words)}
                      </dd>
                      <dt>{words.expected}</dt>
                      <dd>
                        {item.disposition?.acceptance ?? words.noExpected}
                      </dd>
                      <dt>{words.when}</dt>
                      <dd>
                        {item.disposition?.due === "run"
                          ? words.dueRun
                          : item.disposition?.due === "review"
                            ? words.dueReview
                            : item.disposition
                              ? words.dueAssembly
                              : words.duePending}
                      </dd>
                    </dl>
                    <Space wrap>
                      {sourcePin && (
                        <Link
                          to={skillVersionPath(sourcePin.id, sourcePin.hash)}
                        >
                          {words.openSkill} · {sourcePin.name}
                        </Link>
                      )}
                      {stage && !sourcePin && (
                        <Link to={{ hash: stage.key }}>{stage.label}</Link>
                      )}
                      {mapped && route === "plan" && (
                        <Link
                          to={{
                            search:
                              "?mapTab=contract&finding=" +
                              encodeURIComponent(item.id),
                            hash: "mapping",
                          }}
                        >
                          {words.mapBehavior}
                        </Link>
                      )}
                      {route === "question" &&
                        !item.dismissal &&
                        current &&
                        choices.map((choice) => (
                          <div
                            key={choice.question}
                            role="group"
                            aria-label={choice.question}
                          >
                            {choices.length > 1 && (
                              <span>{choice.question} </span>
                            )}
                            {choice.questionId ? (
                              <Link to={questionLink(choice.questionId)}>
                                {words.openQuestion}
                              </Link>
                            ) : (
                              <Button
                                size="small"
                                disabled={busy}
                                onClick={() =>
                                  setQuestionDraft({
                                    ...choice,
                                    findingId: item.id,
                                  })
                                }
                              >
                                {words.ask}
                              </Button>
                            )}
                          </div>
                        ))}
                      {mapped &&
                        route === "plan" &&
                        current &&
                        !item.dismissal && (
                          <AgentPromptButton
                            basePath={basePath}
                            label={words.mapPrompt}
                            loadPrompt={async () => {
                              const map = await questionnaireRequest<{
                                prompt: string | null;
                              }>(basePath, path + "/working-dossier", "GET");
                              if (!map.prompt)
                                throw new Error(
                                  t("workingDossier.waitForCheck"),
                                );
                              return [
                                map.prompt,
                                "Work on this package finding using the checked workflow map and reviewed evidence. Preserve other behavior. Ask for a decision when the evidence leaves the rule open.",
                                JSON.stringify(
                                  {
                                    findingId: item.id,
                                    problem: item.problem,
                                    suggestedChange: item.disposition,
                                    sourceReports: reports
                                      .filter((report) => report.current)
                                      .map((report) => ({
                                        lane: report.lane,
                                        report: report.job_id,
                                        item: report.ordinal + 1,
                                        fix: report.finding.fix,
                                        evidence: report.finding.evidence,
                                      })),
                                  },
                                  null,
                                  2,
                                ),
                              ].join("\n\n");
                            }}
                          />
                        )}
                    </Space>
                    {view.conversation
                      ?.filter(
                        (entry) =>
                          entry.findingId === item.id &&
                          entry.workRevision === item.work_revision,
                      )
                      .map((entry) => (
                        <p key={entry.id}>
                          <strong>
                            {t(
                              entry.action === "defer"
                                ? "finding.manual"
                                : entry.action === "answer"
                                  ? "finding.chatAnswer"
                                  : "finding.chatInstruction",
                            )}
                          </strong>
                          {entry.action !== "instruct" &&
                            entry.question &&
                            " · " + entry.question}
                          {entry.text && " · " + entry.text}
                        </p>
                      ))}
                    <FindingReports
                      reports={reports}
                      packageId={view.packageId}
                      mapped={mapped}
                      words={words}
                    />
                    <details className="finding-options">
                      <summary>{words.more}</summary>
                      {item.disposition && (
                        <p>
                          {words.target} ·{" "}
                          <code>{item.disposition.target}</code>
                        </p>
                      )}
                      {item.fileCount === 0 && <p>{words.emptyFiles}</p>}
                      {item.fileCount !== 0 &&
                        item.subjectHash &&
                        (item.disposition?.sourceSkillId ||
                          item.disposition?.target.startsWith(
                            "implementation/",
                          )) && (
                          <p>
                            {words.resolved} · <code>{item.subjectHash}</code>
                            <br />
                            {words.filesHelp}
                          </p>
                        )}
                      <Space wrap>
                        {current && !item.dismissal && (
                          <Button size="small" onClick={() => edit(item)}>
                            {words.group}
                          </Button>
                        )}
                        <Button
                          size="small"
                          disabled={busy}
                          onClick={() => {
                            setReason("");
                            setExplain({
                              id: item.id,
                              action: item.dismissal ? "reopen" : "dismiss",
                            });
                          }}
                        >
                          {item.dismissal ? words.reopen : words.dismiss}
                        </Button>
                        {!item.dismissal &&
                          view.work.some(
                            (job) =>
                              job.status === "accepted" &&
                              job.finding_ids.includes(item.id),
                          ) && (
                            <Button
                              size="small"
                              disabled={busy}
                              onClick={() => {
                                setReason("");
                                setExplain({ id: item.id, action: "reopen" });
                              }}
                            >
                              {words.reopen}
                            </Button>
                          )}
                      </Space>
                    </details>
                  </article>
                </List.Item>
              );
            }}
          />
          {!!pastJobs.length && (
            <details>
              <summary>
                {words.historyJobs} ({pastJobs.length})
              </summary>
              <ul className="finding-jobs">{pastJobs.map(renderJob)}</ul>
            </details>
          )}
        </>
      )}
      <Modal
        open={!!questionDraft}
        title={words.ask}
        okText={words.saveQuestion}
        cancelText={words.cancel}
        onCancel={() => setQuestionDraft(null)}
        confirmLoading={busy}
        onOk={() => void perform(saveQuestionDraft)}
      >
        <p>{questionDraft?.question}</p>
        <p>{words.questionEffect}</p>
        {failure && <Alert type="error" title={failure} />}
      </Modal>
      <Modal
        title={words.cancelJob}
        open={!!cancelJob}
        onCancel={() => setCancelJob(null)}
        okText={words.cancelJob}
        cancelText={words.cancel}
        confirmLoading={busy}
        onOk={() =>
          void perform(async () => {
            await command({ action: "cancel-grouping", jobId: cancelJob?.id });
            setCancelJob(null);
            setMessage(words.queuedCancelDone);
          })
        }
      >
        <p>{words.cancelText}</p>
      </Modal>
      <Modal
        title={words.group}
        open={editing}
        onCancel={() => setEditing(false)}
        okText={words.save}
        confirmLoading={busy}
        onOk={() => form.submit()}
      >
        <Form
          form={form}
          layout="vertical"
          onFinish={(disposition) =>
            void perform(async () => {
              await command({
                action: "group",
                observationIds,
                disposition: {
                  ...disposition,
                  verifier: signed ? disposition.verifier : undefined,
                },
                findingId: existing,
              });
              setEditing(false);
              setMessage(words.approvedMessage);
              setObservations([]);
            })
          }
        >
          <Form.Item label={words.link}>
            <Select
              allowClear
              value={existing}
              placeholder={words.new}
              options={currentFindings
                .filter(
                  (item) =>
                    item.id === existing || (item.reviewed && item.disposition),
                )
                .map((item) => ({ value: item.id, label: item.problem }))}
              onChange={(id) => {
                setExisting(id);
                const prior = view?.findings.find(
                  (item) => item.id === id,
                )?.disposition;
                if (prior) {
                  form.setFieldsValue(prior);
                  setSigned(!!prior.verifier);
                }
              }}
            />
          </Form.Item>
          <Form.Item
            label={words.subject}
            name="subject"
            rules={[{ required: true }]}
          >
            <Input maxLength={200} />
          </Form.Item>
          <Form.Item
            label={words.route}
            name="route"
            rules={[{ required: true }]}
          >
            <Select
              options={routes.map((route) => ({
                value: route,
                label:
                  mapped && route === "plan" ? words.mappedPlan : words[route],
              }))}
            />
          </Form.Item>
          <Form.Item
            label={words.target}
            name="target"
            rules={[{ required: true }]}
          >
            {route === "lane" ? (
              <Select
                showSearch
                options={view?.laneTargets.map((lane) => ({
                  label: lane.id,
                  options: [...new Set([lane.id, ...lane.targets])].map(
                    (value) => ({ label: value, value }),
                  ),
                }))}
              />
            ) : (
              <Input />
            )}
          </Form.Item>
          <Form.Item
            label={words.authority}
            name="authority"
            rules={[{ required: true }]}
          >
            <Input.TextArea />
          </Form.Item>
          <Form.Item label={words.skill} name="sourceSkillId">
            <Select
              allowClear
              placeholder={words.local}
              options={view?.pins?.map((pin) => ({
                label: pin.name,
                value: pin.id,
              }))}
            />
          </Form.Item>
          <Form.Item name="due" label={words.due} initialValue="assembly">
            <Select
              options={[
                {
                  value: "assembly",
                  label: locale === "zh" ? "组装" : "Assembly",
                },
                {
                  value: "review",
                  label: locale === "zh" ? "软件包审核" : "Package review",
                },
                {
                  value: "run",
                  label: locale === "zh" ? "运行决策" : "Run decision",
                },
              ]}
            />
          </Form.Item>
          <Form.Item name="dependsOn" label={words.dependency}>
            <Select
              mode="multiple"
              options={currentFindings
                .filter(
                  (item) =>
                    item.reviewed && !item.dismissal && item.id !== existing,
                )
                .map((item) => ({ value: item.id, label: item.problem }))}
            />
          </Form.Item>
          <Form.Item
            name="environment"
            label={
              locale === "zh"
                ? "需验证的环境与工具版本（可选）"
                : "Required test environment and tool versions (optional)"
            }
            normalize={(value) => value || undefined}
          >
            <Input />
          </Form.Item>
          <Checkbox
            checked={signed}
            onChange={(event) => setSigned(event.target.checked)}
          >
            {words.signed}
          </Checkbox>
          {signed && (
            <>
              <Form.Item
                name={["verifier", "nodeId"]}
                label={words.node}
                rules={[{ required: true }]}
              >
                <Input />
              </Form.Item>
              <Form.Item
                name={["verifier", "requirementId"]}
                label={words.requirement}
                rules={[{ required: true }]}
              >
                <Input />
              </Form.Item>
            </>
          )}
          <Form.Item
            label={words.acceptance}
            name="acceptance"
            rules={[{ required: true }]}
          >
            <Input.TextArea />
          </Form.Item>
        </Form>
      </Modal>
      <Modal
        open={!!supersede}
        title={words.replace}
        onCancel={() => setSupersede(null)}
        okText={words.confirm}
        confirmLoading={busy}
        onOk={() =>
          void perform(async () => {
            await command({ action: "supersede-plan", jobId: supersede });
            setSupersede(null);
          })
        }
      >
        <p>
          {locale === "zh"
            ? "取消所选修复任务，保留其记录。"
            : "Cancel this repair and retain its history. Individual finding assignments can then be dispatched."}
        </p>
      </Modal>
      <Modal
        open={!!adoption}
        title={words.adoptSource}
        onCancel={() => setAdoption(null)}
        okText={words.confirm}
        confirmLoading={busy}
        onOk={() => void perform(adoptSource)}
      >
        <p>
          {locale === "zh"
            ? "确认导入新的技能版本并替换此工作流固定的版本。"
            : "Import the reviewed Skill version and replace this workflow’s pin."}
        </p>
        <code>{adoption?.source_candidate?.candidateHash}</code>
      </Modal>
      <Modal
        title={words.review}
        open={!!review}
        onCancel={() => setReview(null)}
        okText={confirmation ? words.confirm : words.adopt}
        okButtonProps={{ disabled: review?.status !== "submitted" }}
        onOk={() => void perform(accept)}
        confirmLoading={busy}
      >
        {review && (
          <DraftAssessment
            basePath={basePath}
            jobPath={reviewPath}
            revision={review.revision}
          />
        )}
        {review && (
          <FindingWorkResult
            job={review}
            observations={observations}
            mapped={mapped}
            words={words}
          />
        )}
        {review?.status === "submitted" && (
          <>
            <Input.TextArea
              aria-label={words.reason}
              placeholder={words.reason}
              value={reason}
              onChange={(event) => setReason(event.target.value)}
            />
            <Button
              disabled={busy || !reason.trim()}
              onClick={() =>
                void perform(async () => {
                  await questionnaireRequest(
                    basePath,
                    reviewPath + "/return-plan",
                    "POST",
                    { confirmed: true, revision: review.revision, reason },
                  );
                  setReview(null);
                })
              }
            >
              {words.back}
            </Button>
          </>
        )}
      </Modal>
      <Modal
        title={explain?.action === "reopen" ? words.reopen : words.dismiss}
        open={!!explain}
        onCancel={() => setExplain(null)}
        okText={words.confirm}
        okButtonProps={{ disabled: !reason.trim() }}
        onOk={() =>
          void perform(async () => {
            await command({
              action: explain?.action,
              findingId: explain?.id,
              reason,
            });
            setExplain(null);
          })
        }
      >
        <Input.TextArea
          aria-label={words.reason}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
        />
      </Modal>
    </section>
  );
}
