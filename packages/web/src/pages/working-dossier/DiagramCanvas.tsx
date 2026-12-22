import {
  AimOutlined,
  ExpandOutlined,
  MinusOutlined,
  PlusOutlined,
} from "@ant-design/icons";
import type { MapSymbol } from "@realityjunky/badger";
import { Dropdown } from "antd";
import {
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { useI18n } from "../../i18n/I18nContext.js";
import { usePreferences } from "../../preferences/PreferencesContext.js";
import { fontScaleFactor, typeScale } from "../../theme/tokens.js";
import {
  layoutDossierDiagram,
  NODE_WIDTH,
  type DiagramEdge,
  type EdgeKind,
  type LayoutNode,
} from "./dossier-diagram-layout.js";

export type NodeStatus = "current" | "completed" | "visited" | "upcoming";
export type DiagramHighlights = Record<EdgeKind | "node", Set<string>>;

const MAX_HEIGHT = 520;

type SelectEdge = (edge: DiagramEdge, symbol?: MapSymbol) => void;

export function SelfLoopIcon() {
  return (
    <svg
      aria-hidden="true"
      className="diagram-self-loop-icon"
      width="18"
      height="18"
      viewBox="0 0 20 20"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d="M17 11a7 7 0 1 1-2-6l1.5 1.5M16.5 2v4.5H12" />
    </svg>
  );
}

function SelfLoop({
  edges,
  nodeLabel,
  inspectorId,
  highlighted,
  muted,
  onSelect,
}: {
  edges: DiagramEdge[];
  nodeLabel: string;
  inspectorId: string;
  highlighted: boolean;
  muted: boolean;
  onSelect?: SelectEdge;
}) {
  const { t } = useI18n();
  const icon = (
    <>
      <SelfLoopIcon />
      {edges.length > 1 && edges.length}
    </>
  );
  const appearance = {
    className: "diagram-self-loop",
    "data-highlighted": highlighted,
    "data-muted": muted,
  };
  if (!onSelect)
    return (
      <span {...appearance} aria-hidden="true">
        {icon}
      </span>
    );
  const first = edges[0];
  const multiple = edges.length > 1;
  const menu = multiple || !!first.symbols?.length;
  const label = multiple
    ? t("diagram.selfLoop") + " · " + nodeLabel
    : first.label;
  const button = (
    <button
      {...appearance}
      type="button"
      aria-label={label}
      title={label}
      aria-controls={inspectorId}
      aria-haspopup={menu ? "menu" : undefined}
      onClick={menu ? undefined : () => onSelect(first)}
    >
      {icon}
    </button>
  );
  if (!menu) return button;
  return (
    <Dropdown
      autoFocus
      trigger={["click"]}
      menu={{
        items: edges.flatMap((edge) => {
          const key = edge.kind + "/" + edge.id;
          const variant = edge.variant;
          const kind =
            variant === "proposed" || variant === "documented"
              ? t(`workingDossier.interface.${variant}`)
              : t(`workingDossier.route.${variant}`);
          const name = multiple ? kind + " · " + edge.id : kind;
          return [
            { key, label: name, onClick: () => onSelect(edge) },
            ...(edge.symbols ?? []).map((symbol) => ({
              key: key + "/" + symbol,
              label: t(`mapping.${symbol}`) + " · " + name,
              onClick: () => onSelect(edge, symbol),
            })),
          ];
        }),
      }}
    >
      {button}
    </Dropdown>
  );
}

export function DiagramCanvas({
  label,
  nodes,
  edges,
  inspectorId,
  selected,
  statuses,
  highlights,
  edgeView,
  onSelect,
  onEdgeSelect,
  renderSymbols,
}: {
  label: string;
  nodes: Record<string, LayoutNode>;
  edges: DiagramEdge[];
  inspectorId: string;
  selected?: string | null;
  statuses?: Record<string, NodeStatus>;
  highlights?: DiagramHighlights;
  edgeView?: EdgeKind;
  onSelect(id: string): void;
  onEdgeSelect?: SelectEdge;
  renderSymbols?(edge: DiagramEdge): ReactNode;
}) {
  const { t, format } = useI18n();
  const { preferences } = usePreferences();
  const marker = useId();
  const canvas = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(900);
  const [zoom, setZoom] = useState<number | "fit">(1);
  useLayoutEffect(() => {
    const element = canvas.current!;
    const measure = () => {
      if (element.clientWidth) setWidth(element.clientWidth);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const parallel = new Map<string, number>();
  for (const edge of edges) {
    if (edge.from === edge.to) continue;
    const key = edge.from + "/" + edge.to;
    parallel.set(key, (parallel.get(key) ?? 0) + 1);
  }
  const fontSize = Math.ceil(
    typeScale.base * fontScaleFactor(preferences.fontScale),
  );
  const nodeHeight = Math.max(
    20 + 5 * fontSize,
    36 + 32 * (Math.max(1, ...parallel.values()) - 1),
  );
  const layout = layoutDossierDiagram(
    { nodes },
    edges,
    nodeHeight,
    width,
    zoom === "fit" ? MAX_HEIGHT : undefined,
  );
  const scale =
    zoom === "fit"
      ? Math.min(1, width / layout.width, MAX_HEIGHT / layout.height)
      : zoom;
  const current = layout.nodes.find(
    (node) => statuses?.[node.id] === "current",
  );
  const focusNode =
    current && !selected
      ? current
      : layout.nodes.find(({ id }) =>
          selected ? id === selected : highlights?.node.has(id),
        );
  const focusEdge = layout.paths.find(({ kind, id }) =>
    highlights?.[kind].has(id),
  );
  const focusX = focusEdge
    ? focusEdge.markerPoint.x - NODE_WIDTH / 2
    : focusNode?.x;
  const focusY = focusEdge
    ? focusEdge.markerPoint.y - nodeHeight / 2
    : focusNode?.y;
  useLayoutEffect(() => {
    const element = canvas.current!;
    if (focusX === undefined || focusY === undefined) return;
    const centerX = (focusX + NODE_WIDTH / 2) * scale;
    const centerY = (focusY + nodeHeight / 2) * scale;
    if (
      focusX * scale < element.scrollLeft ||
      (focusX + NODE_WIDTH) * scale > element.scrollLeft + element.clientWidth
    )
      element.scrollLeft = centerX - element.clientWidth / 2;
    if (
      focusY * scale < element.scrollTop ||
      (focusY + nodeHeight) * scale > element.scrollTop + element.clientHeight
    )
      element.scrollTop = centerY - element.clientHeight / 2;
  }, [focusX, focusY, scale, width, nodeHeight]);

  const focused =
    highlights && Object.values(highlights).some((ids) => ids.size);
  const filterEdges = edges.some((edge) => edge.kind === edgeView);
  const isHighlighted = (edge: DiagramEdge) =>
    highlights?.[edge.kind].has(edge.id) ||
    selected === edge.from ||
    selected === edge.to;
  const isMuted = (edge: DiagramEdge) =>
    !isHighlighted(edge) &&
    !!(focused || (filterEdges && edgeView !== edge.kind));
  const count = layout.nodes.filter((item) => item.node.kind === "node").length;
  return (
    <div className="diagram-frame">
      <div className="diagram-toolbar">
        <span>
          {format(count === 1 ? "diagram.oneNode" : "diagram.nodeCount", {
            count,
          })}
        </span>
        {current && (
          <button
            type="button"
            title={t("diagram.locate")}
            aria-label={t("diagram.locate")}
            onClick={() => {
              const element = canvas.current!;
              element.scrollLeft =
                (current.x + NODE_WIDTH / 2) * scale - element.clientWidth / 2;
              element.scrollTop =
                (current.y + nodeHeight / 2) * scale - element.clientHeight / 2;
            }}
          >
            <AimOutlined />
          </button>
        )}
        <button
          type="button"
          title={t("diagram.zoomOut")}
          aria-label={t("diagram.zoomOut")}
          disabled={scale <= 0.4}
          onClick={() => setZoom(Math.max(0.4, scale - 0.2))}
        >
          <MinusOutlined />
        </button>
        <button
          type="button"
          className="diagram-zoom"
          title={t("diagram.reset")}
          aria-label={t("diagram.reset")}
          onClick={() => setZoom(1)}
        >
          {Math.round(scale * 100)}%
        </button>
        <button
          type="button"
          title={t("diagram.zoomIn")}
          aria-label={t("diagram.zoomIn")}
          disabled={scale >= 2}
          onClick={() => setZoom(Math.min(2, scale + 0.2))}
        >
          <PlusOutlined />
        </button>
        <button
          type="button"
          title={t("diagram.fit")}
          aria-label={t("diagram.fit")}
          aria-pressed={zoom === "fit"}
          onClick={() => setZoom(zoom === "fit" ? 1 : "fit")}
        >
          <ExpandOutlined />
        </button>
      </div>
      <div
        ref={canvas}
        className="working-dossier-diagram-canvas"
        role="group"
        tabIndex={0}
        aria-label={label}
        style={{ maxHeight: MAX_HEIGHT }}
      >
        <div
          className="diagram-extent"
          style={{ width: layout.width * scale, height: layout.height * scale }}
        >
          <div
            className="working-dossier-diagram-layout"
            style={{
              width: layout.width,
              height: layout.height,
              transform: "scale(" + scale + ")",
            }}
          >
            <svg
              width={layout.width}
              height={layout.height}
              aria-hidden={!onEdgeSelect}
            >
              <defs>
                <marker
                  id={marker}
                  viewBox="0 0 10 10"
                  refX="9"
                  refY="5"
                  markerWidth="9"
                  markerHeight="9"
                  markerUnits="userSpaceOnUse"
                  orient="auto"
                >
                  <path d="M 0 0 L 10 5 L 0 10 Z" fill="context-stroke" />
                </marker>
              </defs>
              {layout.parentPaths.map((path) => (
                <path
                  key={path}
                  d={path}
                  className="working-dossier-edge"
                  data-variant="parent"
                />
              ))}
              {layout.paths.map((edge) => {
                const { id, kind, variant, path, hitWidth } = edge;
                return (
                  <g key={kind + "/" + id}>
                    <title>{edge.label}</title>
                    <path
                      className="working-dossier-edge"
                      data-highlighted={isHighlighted(edge)}
                      data-muted={isMuted(edge) || undefined}
                      data-variant={variant}
                      d={path}
                      markerEnd={`url(#${marker})`}
                    />
                    {onEdgeSelect && (
                      <path
                        className="working-dossier-edge-target"
                        d={path}
                        strokeWidth={hitWidth}
                        role="button"
                        tabIndex={0}
                        aria-label={edge.label}
                        aria-controls={inspectorId}
                        onClick={() => onEdgeSelect(edge)}
                        onKeyDown={(event) => {
                          if (event.key === "Enter" || event.key === " ") {
                            event.preventDefault();
                            onEdgeSelect(edge);
                          }
                        }}
                      />
                    )}
                  </g>
                );
              })}
            </svg>
            {layout.paths.map((edge) =>
              edge.symbols?.length ? (
                <div
                  className="map-edge-symbols"
                  data-vertical={edge.vertical}
                  key={edge.kind + "/" + edge.id}
                  style={{ left: edge.markerPoint.x, top: edge.markerPoint.y }}
                >
                  {renderSymbols?.(edge)}
                </div>
              ) : null,
            )}
            {layout.nodes.map(({ id, node, number, x, y }) => {
              const status = statuses?.[id];
              const statusText = status && t(`run.nodeStatus.${status}`);
              const loops = layout.selfLoops.get(id);
              const description = t(`workingDossier.kind.${node.kind}`);
              const loopInfo =
                loops && !onEdgeSelect
                  ? [
                      t("diagram.selfLoop"),
                      ...loops.map((edge) => edge.label),
                    ].join(" · ")
                  : undefined;
              return (
                <div
                  key={id}
                  className="diagram-node-slot"
                  style={{
                    left: x,
                    top: y,
                    width: NODE_WIDTH,
                    height: nodeHeight,
                  }}
                >
                  <button
                    type="button"
                    className="working-dossier-node"
                    data-kind={node.kind}
                    data-status={status}
                    aria-label={
                      statusText ? node.label + " " + statusText : node.label
                    }
                    aria-description={
                      loopInfo ? description + " · " + loopInfo : description
                    }
                    aria-current={status === "current" ? "step" : undefined}
                    aria-controls={inspectorId}
                    aria-pressed={selected === id}
                    data-highlighted={
                      highlights?.node.has(id) ?? selected === id
                    }
                    title={loopInfo ? node.label + "\n" + loopInfo : node.label}
                    onClick={() => onSelect(id)}
                  >
                    <b aria-hidden="true" data-number={number} />
                    {statusText && <small>{statusText}</small>}
                    <span>{node.label}</span>
                  </button>
                  {loops && (
                    <SelfLoop
                      edges={loops}
                      nodeLabel={node.label}
                      inspectorId={inspectorId}
                      highlighted={loops.some(isHighlighted)}
                      muted={loops.every(isMuted)}
                      onSelect={onEdgeSelect}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </div>
  );
}
