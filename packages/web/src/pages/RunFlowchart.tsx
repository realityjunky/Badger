import { operationPath, runRoutes } from "@realityjunky/badger/operations";
import { Button, Spin } from "antd";
import { useEffect, useState } from "react";
import type { Run } from "../api/runs.js";
import { read } from "../api/workflows.js";
import { useI18n } from "../i18n/I18nContext.js";
import {
  DiagramCanvas,
  type NodeStatus,
} from "./working-dossier/DiagramCanvas.js";
import type { DiagramEdge } from "./working-dossier/dossier-diagram-layout.js";

interface RunFlow {
  nodes: { id: string; label: string }[];
  edges: { from: string; to: string; label: string }[];
}

export function RunFlowchart({
  basePath,
  run,
  selected,
  onSelect,
}: {
  basePath: string;
  run: Run;
  selected: string | null;
  onSelect(id: string | null): void;
}) {
  const { t } = useI18n();
  const [flow, setFlow] = useState<RunFlow | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void read<RunFlow>(
      basePath,
      operationPath(runRoutes.flow, { runId: run.id }),
      controller.signal,
    ).then((result) => {
      if (!controller.signal.aborted)
        setFlow(result.kind === "ok" ? result.value : null);
    });
    return () => controller.abort();
  }, [basePath, run.id, retry]);
  const state = run.projection;
  const stepIds =
    state?.execution.nodeToStep ?? run.execution?.nodeToStep ?? {};
  const list =
    flow?.nodes ?? Object.keys(stepIds).map((id) => ({ id, label: id }));
  const order = new Map(list.map(({ id }, index) => [id, index]));
  const nodes = Object.fromEntries(
    list.map(({ id, label }, index) => [
      id,
      { kind: "node" as const, order: index, label },
    ]),
  );
  const edges: DiagramEdge[] = (flow?.edges ?? []).map((edge, index) => ({
    ...edge,
    label:
      edge.from === edge.to
        ? edge.label
        : `${edge.from} → ${edge.to} · ${edge.label}`,
    kind: "route",
    id: String(index),
    variant:
      (order.get(edge.to) ?? 0) <= (order.get(edge.from) ?? 0)
        ? "rework"
        : "next",
  }));
  const statuses = Object.fromEntries(
    list.map(({ id }): [string, NodeStatus] => [
      id,
      state?.currentNode === id
        ? "current"
        : state?.completedNodes.includes(id)
          ? "completed"
          : state?.visits.some((visit) => visit.stepId === stepIds[id])
            ? "visited"
            : "upcoming",
    ]),
  );
  return (
    <section className="run-card run-flow" aria-label={t("run.flow")}>
      <div className="run-card-header">
        <div>
          <h2>{t("run.flow")}</h2>
          <p className="run-summary">{t("run.flowHelp")}</p>
        </div>
        <Button onClick={() => onSelect(null)} disabled={!selected}>
          {t("run.allActivity")}
        </Button>
      </div>
      {flow === undefined && <Spin aria-label={t("common.loading")} />}
      {flow === null && (
        <div>
          {t("run.noFlow")}{" "}
          <Button onClick={() => setRetry((value) => value + 1)}>
            {t("workflow.reload")}
          </Button>
        </div>
      )}
      {list.length > 0 && (
        <DiagramCanvas
          label={t("run.flow")}
          nodes={nodes}
          edges={edges}
          inspectorId="run-activity"
          selected={selected}
          statuses={statuses}
          onSelect={onSelect}
        />
      )}
    </section>
  );
}
