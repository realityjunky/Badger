import { useState, type ReactNode } from "react";
import {
  ApiOutlined,
  FileOutlined,
  PauseOutlined,
  SafetyCertificateOutlined,
  UserSwitchOutlined,
} from "@ant-design/icons";
import type { MapAnnotation, MapSymbol } from "@realityjunky/badger";
import type {
  DossierOccurrence,
  WorkingDossierContent,
} from "@realityjunky/badger";
import { useI18n } from "../../i18n/I18nContext.js";
import {
  DiagramCanvas,
  SelfLoopIcon,
  type DiagramHighlights,
} from "./DiagramCanvas.js";
import type { DiagramEdge, EdgeKind } from "./dossier-diagram-layout.js";
import { handoffLabel, routeLabel } from "./DossierFields.js";

export type DossierSelection = {
  kind: EdgeKind | "node" | "skill" | "finding";
  id: string;
};

export type DossierHighlights = DiagramHighlights;

const occurrenceKinds: DossierOccurrence["kind"][] = [
  "node",
  "required-skill-call",
];
const symbolIcons = {
  artifact: FileOutlined,
  hook: ApiOutlined,
  pause: PauseOutlined,
  approval: UserSwitchOutlined,
  guardrail: SafetyCertificateOutlined,
};

export function DossierDiagram({
  content,
  selection,
  highlights,
  edgeView,
  onSelect,
  inspectorId,
  annotations,
  evidenceFields,
}: {
  annotations?: Record<string, MapAnnotation[]>;
  evidenceFields?(ids: string[]): ReactNode;
  content: WorkingDossierContent;
  selection?: DossierSelection;
  highlights: DossierHighlights;
  edgeView?: EdgeKind;
  onSelect(selection: DossierSelection): void;
  inspectorId: string;
}) {
  const { t, format } = useI18n();
  const [activeSymbol, setSymbol] = useState<MapSymbol>();
  const selectedAnnotations = selection
    ? annotations?.[selection.kind + "/" + selection.id]?.filter(
        (item) => item.kind === activeSymbol,
      )
    : undefined;
  const symbolKinds = new Set(
    Object.values(annotations ?? {})
      .flat()
      .map((item) => item.kind),
  );
  const edges: DiagramEdge[] = [
    ...Object.entries(content.interfaces).map(([id, edge]) => ({
      id,
      kind: "interface" as const,
      from: edge.producer,
      to: edge.consumer,
      variant: edge.status,
      label: `${handoffLabel(content, edge.producer, edge.consumer)} · ${t(`workingDossier.interface.${edge.status}`)}`,
    })),
    ...Object.entries(content.routes ?? {}).map(([id, route]) => ({
      id,
      kind: "route" as const,
      from: route.from,
      to: route.to,
      variant: route.kind,
      label: routeLabel(content, route, t, format),
    })),
  ];
  for (const edge of edges) {
    edge.symbols = [
      ...new Set(
        annotations?.[edge.kind + "/" + edge.id]?.map((item) => item.kind),
      ),
    ];
  }
  const nodes = Object.values(content.nodes);
  const edgeLegend = [
    ["documented", t("workingDossier.interface.documented")],
    ["proposed", t("workingDossier.interface.proposed")],
    ["next", t("workingDossier.route.next")],
    ["optional", t("workingDossier.route.optional")],
    ["rework", t("workingDossier.route.rework")],
    ["parent", t("workingDossier.parentNode")],
  ].filter(([variant]) =>
    variant === "parent"
      ? nodes.some(
          (node) => node.parent && content.nodes[node.parent]?.kind === "node",
        )
      : edges.some((edge) => edge.from !== edge.to && edge.variant === variant),
  );

  return (
    <section
      className="working-dossier-diagram"
      aria-label={t("workingDossier.diagram")}
    >
      <h3>{t("workingDossier.diagram")}</h3>
      {nodes.length ? (
        <>
          <DiagramCanvas
            label={t("workingDossier.occurrences")}
            nodes={content.nodes}
            edges={edges}
            inspectorId={inspectorId}
            selected={selection?.kind === "node" ? selection.id : undefined}
            onSelect={(id) => onSelect({ kind: "node", id })}
            onEdgeSelect={({ kind, id }, symbol) => {
              setSymbol(symbol);
              onSelect({ kind, id });
            }}
            highlights={highlights}
            edgeView={edgeView}
            renderSymbols={(edge) =>
              edge.symbols?.map((kind) => {
                const Icon = symbolIcons[kind],
                  name = t(`mapping.${kind}`);
                return (
                  <button
                    type="button"
                    key={kind}
                    aria-label={name + " · " + edge.label}
                    title={name}
                    data-kind={kind}
                    aria-controls={inspectorId}
                    aria-pressed={
                      selection?.kind === edge.kind &&
                      selection.id === edge.id &&
                      activeSymbol === kind
                    }
                    onClick={() => {
                      setSymbol(kind);
                      onSelect({ kind: edge.kind, id: edge.id });
                    }}
                  >
                    <Icon />
                  </button>
                );
              })
            }
          />
          <ul className="working-dossier-legend">
            {[...symbolKinds].map((kind) => {
              const Icon = symbolIcons[kind];
              return (
                <li key={kind}>
                  <Icon />
                  {t(`mapping.${kind}`)}
                </li>
              );
            })}
            {occurrenceKinds
              .filter((kind) => nodes.some((node) => node.kind === kind))
              .map((kind) => (
                <li key={kind}>
                  <span
                    className="working-dossier-node-swatch"
                    data-kind={kind}
                    aria-hidden="true"
                  />
                  {t(`workingDossier.kind.${kind}`)}
                </li>
              ))}
            {edges.some((edge) => edge.from === edge.to) && (
              <li>
                <SelfLoopIcon />
                {t("diagram.selfLoop")}
              </li>
            )}
            {edgeLegend.map(([variant, label]) => (
              <li key={variant}>
                <svg width="28" height="8" aria-hidden="true">
                  <path
                    className="working-dossier-edge"
                    data-variant={variant}
                    d="M 1 4 H 27"
                  />
                </svg>
                {label}
              </li>
            ))}
          </ul>
          {!!selectedAnnotations?.length && (
            <section className="map-annotation-inspector" aria-live="polite">
              <h4>{t(`mapping.${activeSymbol!}`)}</h4>
              {activeSymbol === "hook" && <p>{t("mapping.hookEvidence")}</p>}
              {selectedAnnotations.map((item, index) => (
                <div key={index}>
                  <strong>{item.title}</strong>
                  {item.details.length > 0 && (
                    <ul>
                      {item.details.map((detail, num) => (
                        <li key={num}>{detail}</li>
                      ))}
                    </ul>
                  )}
                </div>
              ))}
              {evidenceFields?.([
                ...new Set(selectedAnnotations.flatMap((item) => item.fields)),
              ])}
            </section>
          )}
        </>
      ) : (
        <p className="muted">{t("workingDossier.noOccurrences")}</p>
      )}
    </section>
  );
}
