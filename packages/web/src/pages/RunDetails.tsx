import { Provenance } from "../components/Provenance.js";
import {
  ApartmentOutlined,
  AuditOutlined,
  FileSearchOutlined,
  FileTextOutlined,
  HistoryOutlined,
  RightOutlined,
  ThunderboltOutlined,
} from "@ant-design/icons";
import { Alert, Button, Empty, Space, Spin, Tabs } from "antd";
import type { ReactNode } from "react";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import type { Run } from "../api/runs.js";
import { StatusPill, type PillTone } from "../components/StatusPill.js";
import { useI18n } from "../i18n/I18nContext.js";
import { RunFlowchart } from "./RunFlowchart.js";
import { RunGatePanel, useRunGate } from "./RunGatePanel.js";
import { PhaseReconciliation } from "./PhaseReconciliation.js";

type Projection = NonNullable<Run["projection"]>;
type PendingAction = NonNullable<Projection["pendingAction"]>;
type Scope = NonNullable<PendingAction["scope"]>;
type Finalization = NonNullable<
  NonNullable<Run["continuation"]>["finalizationPreview"]
>;
type FormatTime = (value: string | number) => string;

const runStatusTones: Record<Projection["status"], PillTone> = {
  running: "info",
  waiting: "warning",
  blocked: "danger",
  completed: "success",
};

export function RunDetails({
  basePath,
  run,
  eventsLoading,
}: {
  basePath: string;
  run: Run;
  eventsLoading: boolean;
}) {
  const { t, format, locale } = useI18n();
  const [params, setParams] = useSearchParams();
  const state = run.projection;
  const runPending =
    state?.pendingAction ?? run.continuation?.pendingAction ?? undefined;
  const [defaultTab] = useState(() =>
    run.integrityFindings.length
      ? "findings"
      : runPending
        ? "pending"
        : "attempts",
  );
  const {
    gate: runGate,
    failure,
    loading,
    reload,
  } = useRunGate(basePath, run.id);
  const nodeToStep =
    state?.execution.nodeToStep ?? run.execution?.nodeToStep ?? {};
  const selectedNode = params.get("node");
  const step =
    selectedNode && Object.hasOwn(nodeToStep, selectedNode)
      ? nodeToStep[selectedNode]
      : undefined;
  const pending = !step || runPending?.stepId === step ? runPending : undefined;
  const gate =
    !step || runGate?.pendingAction.stepId === step ? runGate : undefined;
  const visits = (state?.visits ?? []).filter(
    (visit) => !step || visit.stepId === step,
  );
  const actions = new Set(
    visits.flatMap((visit) =>
      visit.outcomes.map((outcome) => outcome.actionId),
    ),
  );
  if (pending) actions.add(pending.id);
  if (gate) actions.add(gate.pendingAction.id);
  const gateForEvidence =
    gate?.state === "open" ||
    (gate?.state === "answered" &&
      (!pending || pending.id === gate.pendingAction.id))
      ? gate
      : undefined;
  const scope = (gateForEvidence?.pendingAction ?? pending)?.scope;
  const finalization = gateForEvidence
    ? gateForEvidence.finalizationPreview
    : !step || pending
      ? run.continuation?.finalizationPreview
      : undefined;
  const receipts = (state?.artifactReceipts ?? []).filter(
    (receipt) => !step || receipt.producer.nodeId === selectedNode,
  );
  const findings = (state?.findings ?? []).filter((finding) => {
    if (!step) return true;
    const action = finding.currentActionId ?? finding.operation?.args?.[0];
    return !!action && actions.has(action);
  });
  const integrity = step ? [] : run.integrityFindings;
  const time: FormatTime = (value) => new Date(value).toLocaleString(locale);
  const afterSequence = params.get("afterSequence");
  const changeTab = (key: string, sequence?: number) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      next.set("tab", key);
      if (sequence !== undefined) next.set("afterSequence", String(sequence));
      return next;
    });
  const selectNode = (nodeId: string | null) =>
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (nodeId) next.set("node", nodeId);
      else next.delete("node");
      if (nodeId && activeTab === "events") next.set("tab", "attempts");
      return next;
    });

  const tabs = [
    {
      key: "pending",
      label: t("run.pending"),
      icon: <ThunderboltOutlined aria-hidden />,
      children: (
        <div className="run-panel">
          {failure && <Alert type="error" showIcon title={failure} />}
          {gate && (
            <RunGatePanel
              key={`${gate.id}:${gate.state}`}
              basePath={basePath}
              runId={run.id}
              gate={gate}
              onChanged={reload}
              onEvidence={() => changeTab("evidence")}
            >
              <RunJsonDetails
                label={t("run.actionDetails")}
                value={gate.pendingAction}
              />
            </RunGatePanel>
          )}
          {pending && gate?.state !== "open" && (
            <div className="run-card">
              <div className="run-card-header">
                <h2>
                  {pending.question ?? pending.prompt ?? t("run.pending")}
                </h2>
                <StatusPill tone="neutral">{pending.type}</StatusPill>
              </div>
              <RunJsonDetails label={t("run.actionDetails")} value={pending} />
            </div>
          )}
          {loading && !pending && <Spin aria-label={t("common.loading")} />}
          {!loading &&
            !failure &&
            !pending &&
            gate?.state !== "open" &&
            gate?.state !== "answered" && (
              <RunEmpty description={t("run.noAction")} />
            )}
        </div>
      ),
    },
    {
      key: "evidence",
      label: t("run.gateScope"),
      icon: <FileSearchOutlined aria-hidden />,
      children: (
        <>
          <Provenance index={run.provenance} />
          <RunBoundEvidence
            scope={scope}
            finalization={finalization}
            loading={loading}
            failure={failure}
          />
        </>
      ),
    },
    {
      key: "attempts",
      label: <RunTabLabel label={t("run.attempts")} count={visits.length} />,
      icon: <ApartmentOutlined aria-hidden />,
      children: <RunAttempts state={state} visits={visits} />,
    },
    {
      key: "receipts",
      label: <RunTabLabel label={t("run.receipts")} count={receipts.length} />,
      icon: <FileTextOutlined aria-hidden />,
      children: <RunReceipts receipts={receipts} time={time} />,
    },
    {
      key: "findings",
      label: (
        <RunTabLabel
          label={t("run.findings")}
          count={integrity.length + findings.length}
          attention={integrity.length > 0}
        />
      ),
      icon: <AuditOutlined aria-hidden />,
      children: <RunFindings findings={findings} integrity={integrity} />,
    },
    {
      key: "events",
      label: (
        <RunTabLabel
          label={t(step ? "run.allEvents" : "run.events")}
          count={run.lastSequence}
        />
      ),
      icon: <HistoryOutlined aria-hidden />,
      children: (
        <RunEvents
          run={run}
          time={time}
          afterSequence={Number(afterSequence ?? 0)}
          loading={eventsLoading}
          onPage={(sequence) => changeTab("events", sequence)}
        />
      ),
    },
  ];
  const requestedTab = params.get("tab");
  const activeTab =
    tabs.find(({ key }) => key === requestedTab)?.key ??
    (afterSequence === null ? defaultTab : "events");

  return (
    <div className="run-detail">
      <section className="run-card run-overview" aria-label={t("run.overview")}>
        {run.continuation?.phaseEntry && (
          <details>
            <summary>
              {t("phase.entry")} · {run.continuation.phaseEntry.entryPointId}
            </summary>
            <p>
              {t("phase.sources")} · {run.continuation.phaseEntry.count}
            </p>
            <code style={{ overflowWrap: "anywhere" }}>
              {run.continuation.phaseEntry.previewHash}
            </code>
            {run.continuation.phaseEntry.count > 0 && (
              <p>{t("phase.authorize")}</p>
            )}
          </details>
        )}
        {run.continuation?.phaseEntry && (
          <PhaseReconciliation
            key={
              run.id +
              ":" +
              run.continuation.phaseEntry.previewHash +
              ":" +
              run.continuation.revision
            }
            run={run.continuation}
          />
        )}
        <div className="run-overview-top">
          <Space wrap>
            <StatusPill tone={state ? runStatusTones[state.status] : "neutral"}>
              {state ? t(`run.status.${state.status}`) : t("run.registered")}
            </StatusPill>
            {run.testRun && (
              <StatusPill tone="neutral">{t("run.test")}</StatusPill>
            )}
          </Space>
          <Link to={`/workflows/${run.workflowId}`}>
            {t("run.openWorkflow")}
          </Link>
        </div>
        <RunFields
          fields={[
            { label: t("run.node"), value: state?.currentNode ?? "—" },
            { label: t("run.pending"), value: runPending?.type ?? "—" },
            { label: t("run.person"), value: run.personName },
            { label: t("run.host"), value: run.hostLabel },
            { label: t("run.agent"), value: run.agentHost },
            {
              label: t("run.updated"),
              value: (
                <time dateTime={run.updatedAt}>{time(run.updatedAt)}</time>
              ),
            },
            { label: t("run.sequence"), value: run.lastSequence },
            { label: t("run.publication"), value: run.publicationId },
            {
              label: t("run.package"),
              value: <code>{run.packageHash}</code>,
              wide: true,
            },
          ]}
        />
      </section>
      {run.needsRecovery && (
        <Alert
          type="warning"
          showIcon
          title={t("run.recoveryRequired")}
          description={t("run.recoveryHelp")}
        />
      )}
      {run.continuation?.finalizationPending && (
        <Alert
          type="warning"
          showIcon
          title={t("run.finalizationPending")}
          description={run.continuation.finalizationPending.status}
        />
      )}
      {run.continuation?.snapshotCompacted && (
        <Alert type="info" showIcon title={t("run.snapshotCompacted")} />
      )}
      {run.recovery && (
        <Alert
          type={
            run.recovery.outcome === "settled" && !run.needsRecovery
              ? "success"
              : "warning"
          }
          showIcon
          title={t(`run.recovery.${run.recovery.outcome}`)}
          description={format("run.recoveryResult", {
            time: time(run.recovery.reportedAt),
            revision: run.recovery.revision,
            sequence: run.recovery.lastSequence,
          })}
        />
      )}
      <RunFlowchart
        basePath={basePath}
        run={run}
        selected={step ? selectedNode : null}
        onSelect={selectNode}
      />
      <Tabs
        id="run-activity"
        className="run-tabs"
        activeKey={activeTab}
        onChange={changeTab}
        animated={false}
        destroyOnHidden={false}
        items={tabs}
      />
    </div>
  );
}

function RunTabLabel({
  label,
  count,
  attention,
}: {
  label: string;
  count: number;
  attention?: boolean;
}) {
  const { locale } = useI18n();
  return (
    <span className="run-tab-label">
      {label}
      <span
        aria-hidden="true"
        className={
          attention ? "run-tab-count run-tab-count-attention" : "run-tab-count"
        }
      >
        {count.toLocaleString(locale)}
      </span>
    </span>
  );
}

function RunFields({
  fields,
}: {
  fields: { label: string; value: ReactNode; wide?: boolean }[];
}) {
  return (
    <dl className="run-fields">
      {fields.map(({ label, value, wide }) => (
        <div key={label} className={wide ? "run-field-wide" : undefined}>
          <dt>{label}</dt>
          <dd>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RunEmpty({ description }: { description: string }) {
  return (
    <div className="run-empty">
      <Empty image={Empty.PRESENTED_IMAGE_SIMPLE} description={description} />
    </div>
  );
}

function RunJson({ value }: { value: unknown }) {
  return <pre className="run-json">{JSON.stringify(value, null, 2)}</pre>;
}

function RunJsonDetails({ label, value }: { label: string; value: unknown }) {
  return (
    <details className="run-json-details">
      <summary>
        <RightOutlined aria-hidden />
        {label}
      </summary>
      <RunJson value={value} />
    </details>
  );
}

function RunBoundEvidence({
  scope,
  finalization,
  loading,
  failure,
}: {
  scope?: Scope;
  finalization?: Finalization | null;
  loading: boolean;
  failure: string | null;
}) {
  const { t } = useI18n();
  const groups = [
    { title: t("run.boundArtifacts"), entries: scope?.artifacts ?? [] },
    { title: t("run.boundEvidence"), entries: scope?.evidence ?? [] },
  ].filter(({ entries }) => entries.length > 0);

  return (
    <div className="run-panel">
      {failure && <Alert type="error" showIcon title={failure} />}
      {groups.length > 0 && (
        <div className="run-evidence-groups">
          {groups.map(({ title, entries }) => (
            <section className="run-panel" key={title} aria-label={title}>
              <h2>{title}</h2>
              <ul className="run-card-grid" role="list">
                {entries.map((entry) => (
                  <li className="run-card" key={entry.id}>
                    <div className="run-card-header">
                      <h3>{entry.id}</h3>
                      {entry.required && (
                        <StatusPill tone="info">
                          {t("run.requiredEvidence")}
                        </StatusPill>
                      )}
                    </div>
                    <RunFields
                      fields={[
                        {
                          label: t("run.evidenceVersion"),
                          value: <code>{entry.versionId}</code>,
                        },
                        {
                          label: t("run.attempt"),
                          value: <code>{entry.producer.attemptId}</code>,
                        },
                        {
                          label: "SHA-256",
                          value: <code>{entry.contentHash}</code>,
                          wide: true,
                        },
                      ]}
                    />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
      {scope && groups.length > 0 && (
        <RunJsonDetails label={t("run.evidenceDetails")} value={scope} />
      )}
      {finalization && (
        <section className="run-card" aria-label={t("run.gateEffects")}>
          <h2>{t("run.gateEffects")}</h2>
          <ul className="run-effects" role="list">
            {finalization.operations.map((operation) => (
              <li key={operation.id}>
                <StatusPill
                  tone={operation.kind === "remove" ? "danger" : "info"}
                >
                  {t(`run.operation.${operation.kind}`)}
                </StatusPill>
                <div>
                  <code>{operation.rootId}</code>
                  {operation.source && <code>{operation.source} →</code>}
                  <code>{operation.target}</code>
                </div>
              </li>
            ))}
          </ul>
          <RunJsonDetails
            label={t("run.finalizationDetails")}
            value={finalization}
          />
        </section>
      )}
      {loading && !groups.length && !finalization && (
        <Spin aria-label={t("common.loading")} />
      )}
      {!loading && !failure && !groups.length && !finalization && (
        <RunEmpty description={t("run.noEvidence")} />
      )}
    </div>
  );
}

function RunAttempts({
  state,
  visits,
}: {
  state: Run["projection"];
  visits: Projection["visits"];
}) {
  const { t, format } = useI18n();
  if (!state) return <RunEmpty description={t("run.noAttempts")} />;

  const nodes = Object.entries(state.execution.nodeToStep);
  return (
    <div className="run-panel">
      {state.historySummary && state.historySummary.omitted > 0 && (
        <Alert
          type="info"
          showIcon
          title={format("run.historyLimit", state.historySummary)}
        />
      )}
      {visits.length === 0 ? (
        <RunEmpty description={t("run.noAttempts")} />
      ) : (
        <ul className="run-card-grid" role="list">
          {visits.map((visit) => {
            const latest = visit.outcomes.at(-1);
            const node =
              nodes.find(([, step]) => step === visit.stepId)?.[0] ??
              visit.stepId;
            return (
              <li className="run-card" key={visit.attemptId}>
                <div className="run-card-header">
                  <div>
                    <h3>{node}</h3>
                    <code className="run-subtle">{visit.attemptId}</code>
                  </div>
                  <StatusPill
                    tone={
                      !latest
                        ? "neutral"
                        : latest.status === "succeeded"
                          ? "success"
                          : "danger"
                    }
                  >
                    {latest
                      ? t(`run.outcome.${latest.status}`)
                      : t("run.attemptPending")}
                  </StatusPill>
                </div>
                <RunFields
                  fields={[
                    { label: t("run.visit"), value: visit.visitOrdinal },
                    { label: t("run.cycle"), value: visit.cycleId ?? "—" },
                  ]}
                />
                {latest?.summary && (
                  <p className="run-summary">{latest.summary}</p>
                )}
                <RunJsonDetails label={t("run.attemptDetails")} value={visit} />
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

function RunReceipts({
  receipts,
  time,
}: {
  receipts: Projection["artifactReceipts"];
  time: FormatTime;
}) {
  const { t, locale } = useI18n();
  if (!receipts.length) return <RunEmpty description={t("run.noReceipts")} />;
  return (
    <ul className="run-card-grid" role="list">
      {receipts.map((receipt, i) => (
        <li
          className="run-card"
          key={`${receipt.artifactId}:${receipt.producer.attemptId}:${receipt.path}:${i}`}
        >
          <div className="run-card-header">
            <h3>{receipt.artifactId}</h3>
          </div>
          <RunFields
            fields={[
              {
                label: t("run.path"),
                value: <code>{receipt.path}</code>,
                wide: true,
              },
              {
                label: t("run.root"),
                value: receipt.root ? (
                  <>
                    {receipt.root.name} · <code>{receipt.root.path}</code>
                  </>
                ) : (
                  t("run.localRoot")
                ),
                wide: true,
              },
              {
                label: t("run.attempt"),
                value: <code>{receipt.producer.attemptId}</code>,
              },
              {
                label: t("run.bytes"),
                value: receipt.size.toLocaleString(locale),
              },
              { label: t("run.modified"), value: time(receipt.mtimeMs) },
              {
                label: "SHA-256",
                value: <code>{receipt.sha256}</code>,
                wide: true,
              },
            ]}
          />
        </li>
      ))}
    </ul>
  );
}

function RunFindings({
  findings,
  integrity,
}: {
  findings: Projection["findings"];
  integrity: Run["integrityFindings"];
}) {
  const { t } = useI18n();
  if (!integrity.length && !findings.length)
    return <RunEmpty description={t("run.noFindings")} />;

  return (
    <ul className="run-findings" role="list">
      {integrity.map((finding) => (
        <li key={finding.code}>
          <Alert
            type="error"
            showIcon
            title={t(`run.integrity.${finding.code}`)}
            description={
              <RunJsonDetails
                label={t("run.integrityEvidence")}
                value={finding.evidence}
              />
            }
          />
        </li>
      ))}
      {findings.map((finding, i) => (
        <li key={`${finding.code}:${i}`}>
          <Alert
            type={finding.severity}
            showIcon
            title={finding.message}
            description={finding.path && <code>{finding.path}</code>}
          />
        </li>
      ))}
    </ul>
  );
}

function RunEvents({
  run,
  time,
  afterSequence,
  loading,
  onPage,
}: {
  run: Run;
  time: FormatTime;
  afterSequence: number;
  loading: boolean;
  onPage(sequence: number): void;
}) {
  const { t, format, locale } = useI18n();
  const events = run.events ?? [];
  const first = events[0]?.sequence;
  const last = events.at(-1)?.sequence;
  return (
    <div className="run-panel" aria-busy={loading}>
      {(first !== undefined || afterSequence > 0) && (
        <div className="run-events-toolbar">
          <span className="run-subtle" role="status">
            {first !== undefined && last !== undefined
              ? format("run.eventsRange", {
                  first,
                  last,
                  total: run.lastSequence,
                })
              : null}
          </span>
          <Space wrap>
            <Button
              disabled={loading || afterSequence === 0}
              onClick={() => onPage(0)}
            >
              {t("run.firstEvents")}
            </Button>
            <Button
              disabled={loading || !run.eventsTruncated || last === undefined}
              onClick={() => {
                if (last !== undefined) onPage(last);
              }}
            >
              {t("run.nextEvents")}
            </Button>
          </Space>
        </div>
      )}
      <Spin spinning={loading} aria-label={t("common.loading")}>
        {events.length === 0 ? (
          <RunEmpty description={t("run.noEvents")} />
        ) : (
          <ol className="run-events" role="list" aria-label={t("run.events")}>
            {events.map((event) => (
              <li key={event.sequence}>
                <details className="run-event">
                  <summary>
                    <RightOutlined aria-hidden />
                    <span className="run-event-sequence">
                      #{event.sequence.toLocaleString(locale)}
                    </span>
                    <code>{event.type}</code>
                    <time dateTime={event.timestamp}>
                      {time(event.timestamp)}
                    </time>
                  </summary>
                  <RunJson value={event.data} />
                </details>
              </li>
            ))}
          </ol>
        )}
      </Spin>
    </div>
  );
}
