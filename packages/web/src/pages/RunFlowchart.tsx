import { Button, Spin } from "antd";
import { useEffect, useId, useState } from "react";
import type { Run } from "../api/runs.js";
import { read } from "../api/workflows.js";
import { useI18n } from "../i18n/I18nContext.js";
import {
  layoutDossierDiagram,
  NODE_WIDTH,
} from "./working-dossier/dossier-diagram-layout.js";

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
  const marker = useId();
  const [flow, setFlow] = useState<RunFlow | null>();
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    void read<RunFlow>(
      basePath,
      `/runs/${encodeURIComponent(run.id)}/flow`,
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
  const height = 96;
  const layout = layoutDossierDiagram(
    {
      nodes: Object.fromEntries(
        list.map(({ id, label }, index) => [
          id,
          {
            kind: "node" as const,
            order: index,
            label,
          },
        ]),
      ),
    },
    (flow?.edges ?? []).map((edge, index) => ({
      ...edge,
      kind: "route",
      id: String(index),
      variant:
        (order.get(edge.to) ?? 0) <= (order.get(edge.from) ?? 0)
          ? "rework"
          : "next",
    })),
    height,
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
        <div
          className="working-dossier-diagram-canvas"
          role="group"
          aria-label={t("run.flow")}
          tabIndex={0}
        >
          <div
            className="working-dossier-diagram-layout"
            style={{ width: layout.width, height: layout.height }}
          >
            <svg width={layout.width} height={layout.height} aria-hidden="true">
              <defs>
                <marker
                  id={marker}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="7"
                  markerHeight="7"
                  orient="auto"
                >
                  <path d="M0 0 L10 5 L0 10 Z" fill="context-stroke" />
                </marker>
              </defs>
              {layout.paths.map((edge) => (
                <path
                  key={edge.id}
                  d={edge.path}
                  className="working-dossier-edge"
                  data-variant={edge.variant}
                  markerEnd={`url(#${marker})`}
                >
                  <title>
                    {edge.from} → {edge.to} · {edge.label}
                  </title>
                </path>
              ))}
            </svg>
            {layout.nodes.map(({ id, node, x, y }) => (
              <button
                type="button"
                key={id}
                className="working-dossier-node"
                style={{ left: x, top: y, width: NODE_WIDTH, height }}
                aria-controls="run-activity"
                aria-pressed={selected === id}
                title={node.label}
                onClick={() => onSelect(id)}
              >
                <span>{node.label}</span>
                <small>
                  {t(
                    state?.currentNode === id
                      ? "run.nodeStatus.current"
                      : state?.completedNodes.includes(id)
                        ? "run.nodeStatus.completed"
                        : state?.visits.some((v) => v.stepId === stepIds[id])
                          ? "run.nodeStatus.visited"
                          : "run.nodeStatus.upcoming",
                  )}
                </small>
              </button>
            ))}
          </div>
        </div>
      )}
    </section>
  );
}
