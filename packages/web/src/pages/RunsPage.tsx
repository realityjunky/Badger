import { operationPath, runRoutes } from "@realityjunky/badger/operations";
import { Alert, Empty, Select, Space, Spin, Table, Tag } from "antd";
import { useEffect, useState } from "react";
import { Link, useParams, useSearchParams } from "react-router-dom";
import { parseRun, type Run } from "../api/runs.js";
import {
  QuestionnaireError,
  questionnaireRequest,
} from "../api/questionnaire.js";
import { loadWorkflows, type WorkflowCatalog } from "../api/workflows.js";
import { readBasePath } from "../app/paths.js";
import { PageHeader } from "../components/PageHeader.js";
import { ReloadRecordsButton } from "../components/ReloadRecordsButton.js";
import { useI18n } from "../i18n/I18nContext.js";
import { StatusPill } from "../components/StatusPill.js";
import { RunDetails } from "./RunDetails.js";

export function RunsPage() {
  const { t, locale } = useI18n();
  const { runId } = useParams();
  const [params, setParams] = useSearchParams();
  const workflow = runId ? null : params.get("workflow");
  const afterSequence = runId ? params.get("afterSequence") : null;
  const basePath = readBasePath(document);
  const [catalog, setCatalog] = useState<WorkflowCatalog | null>(null);
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [report, setReport] = useState<{
    run: Run;
    afterSequence: string | null;
  } | null>(null);
  const run = report?.run;
  const [failure, setFailure] = useState<string | null>(null);
  const [refresh, setRefresh] = useState(0);
  const time = (value: string) => new Date(value).toLocaleString(locale);
  useEffect(() => {
    const controller = new AbortController();
    void loadWorkflows(basePath, controller.signal).then((result) => {
      if (!controller.signal.aborted && result.kind === "ok")
        setCatalog(result.value);
    });
    return () => controller.abort();
  }, [basePath]);
  useEffect(() => {
    setFailure(null);
    setReport(null);
    setRuns(null);
  }, [basePath, runId, workflow]);
  useEffect(() => {
    const controller = new AbortController();
    let loading = false;
    const load = async () => {
      if (loading) return;
      loading = true;
      try {
        const result = await questionnaireRequest<{ run?: Run; runs?: Run[] }>(
          basePath,
          runId
            ? `${operationPath(runRoutes.detail, { runId })}${afterSequence === null ? "" : `?afterSequence=${encodeURIComponent(afterSequence)}`}`
            : workflow
              ? operationPath(runRoutes.workflow, { workflowId: workflow })
              : runRoutes.mine.path,
          "GET",
          undefined,
          controller.signal,
        );
        if (!controller.signal.aborted) {
          setReport(
            result.run
              ? {
                  run: parseRun(result.run, Number(afterSequence)),
                  afterSequence,
                }
              : null,
          );
          setRuns(result.runs?.map((item) => parseRun(item)) ?? null);
          setFailure(null);
        }
      } catch (error) {
        if (!controller.signal.aborted) {
          if (
            error instanceof QuestionnaireError &&
            [401, 403, 404].includes(error.status)
          ) {
            setReport(null);
            setRuns(null);
          }
          setFailure(error instanceof Error ? error.message : t("run.failed"));
        }
      } finally {
        loading = false;
      }
    };
    void load();
    const timer = setInterval(() => void load(), 5000);
    return () => {
      controller.abort();
      clearInterval(timer);
    };
  }, [basePath, runId, workflow, afterSequence, refresh]);
  return (
    <div className="page runs-page" data-testid="page-runs">
      <PageHeader
        title={run?.localRunId ?? t("page.runs.title")}
        description={runId ? undefined : t("page.runs.description")}
        actions={
          <Space wrap>
            {runId && (
              <Link
                to={
                  run
                    ? `/runs?workflow=${encodeURIComponent(run.workflowId)}`
                    : "/runs"
                }
              >
                {t("run.back")}
              </Link>
            )}
            <ReloadRecordsButton
              onClick={() => setRefresh((value) => value + 1)}
            />
          </Space>
        }
      />
      {failure && <Alert type="error" showIcon message={failure} />}
      {!runId && (
        <div className="run-filter">
          <label id="run-workflow-label">{t("run.workflow")}</label>
          <Select
            aria-labelledby="run-workflow-label"
            value={workflow ?? "mine"}
            onChange={(value) =>
              setParams(value === "mine" ? {} : { workflow: value })
            }
            options={[
              { value: "mine", label: t("run.mine") },
              ...(catalog?.workflows ?? []).map((w) => ({
                value: w.id,
                label: w.name,
              })),
            ]}
          />
        </div>
      )}
      {!failure && !run && !runs && <Spin aria-label={t("common.loading")} />}
      {runs &&
        (runs.length === 0 ? (
          <Empty description={t("run.empty")} />
        ) : (
          <Table
            dataSource={runs}
            rowKey="id"
            pagination={{ pageSize: 20 }}
            scroll={{ x: 750 }}
            columns={[
              {
                title: t("run.name"),
                dataIndex: "localRunId",
                render: (value: string, r: Run) => (
                  <Link to={`/runs/${r.id}`}>{value}</Link>
                ),
              },
              {
                title: t("run.status"),
                render: (_: unknown, r: Run) => (
                  <Tag>
                    {r.projection
                      ? t(`run.status.${r.projection.status}`)
                      : t("run.registered")}
                  </Tag>
                ),
              },
              {
                title: t("run.node"),
                render: (_: unknown, r: Run) =>
                  r.projection?.currentNode ?? "—",
              },
              {
                title: t("run.recovery"),
                render: (_: unknown, r: Run) =>
                  r.needsRecovery ? (
                    <StatusPill tone="warning">
                      {t("run.recoveryRequired")}
                    </StatusPill>
                  ) : r.recovery ? (
                    t(`run.recovery.${r.recovery.outcome}`)
                  ) : (
                    "—"
                  ),
              },
              { title: t("run.person"), dataIndex: "personName" },
              { title: t("run.host"), dataIndex: "hostLabel" },
              { title: t("run.updated"), dataIndex: "updatedAt", render: time },
            ]}
          />
        ))}
      {report && (
        <RunDetails
          key={report.run.id}
          basePath={basePath}
          run={report.run}
          eventsLoading={!failure && report.afterSequence !== afterSequence}
        />
      )}
    </div>
  );
}
