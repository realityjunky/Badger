import type {
  DossierInterface,
  DossierOccurrence,
  DossierRoute,
  MapSymbol,
} from "@realityjunky/badger";

export const NODE_WIDTH = 172;
const MARGIN = 20;
const MAX_COLUMNS = 5;
const CALL_GAP = 20;
const BRANCH_GAP = 32;
const TRACK_GAP = 34;

export type EdgeKind = "interface" | "route";

export interface DiagramEdge {
  id: string;
  kind: EdgeKind;
  from: string;
  to: string;
  variant: DossierInterface["status"] | DossierRoute["kind"];
  label: string;
  symbols?: MapSymbol[];
}

interface Point {
  x: number;
  y: number;
}

export type LayoutNode = Pick<
  DossierOccurrence,
  "kind" | "parent" | "order" | "label"
>;

interface DiagramNode extends Point {
  id: string;
  node: LayoutNode;
  column: number;
  band: number;
  first: boolean;
  last: boolean;
  number: string;
}

type Side = "left" | "right" | "top" | "bottom";

interface Port {
  node: DiagramNode;
  side: Side;
  order: number;
  offset: number;
  spacing: number;
  lane?: number;
}

function rankNodes(nodes: Record<string, LayoutNode>, edges: DiagramEdge[]) {
  const ordered = Object.entries(nodes).sort(
    ([firstId, first], [secondId, second]) =>
      first.order - second.order || firstId.localeCompare(secondId),
  );
  const roots: typeof ordered = [];
  const calls = new Map<string, typeof ordered>();
  for (const entry of ordered) {
    const { kind, parent } = entry[1];
    if (
      kind === "required-skill-call" &&
      parent &&
      Object.hasOwn(nodes, parent) &&
      nodes[parent].kind === "node"
    ) {
      const children = calls.get(parent) ?? [];
      children.push(entry);
      calls.set(parent, children);
    } else {
      roots.push(entry);
    }
  }

  const incoming = new Map<string, DiagramEdge[]>();
  for (const edge of edges) {
    if (edge.variant === "rework") continue;
    const predecessors = incoming.get(edge.to) ?? [];
    predecessors.push(edge);
    incoming.set(edge.to, predecessors);
  }
  const ranks: (typeof ordered)[][] = [];
  const assigned = new Map<string, number>();
  for (const root of roots) {
    const [id] = root;
    const previous =
      incoming.get(id)?.filter((edge) => assigned.has(edge.from)) ?? [];
    const routes = previous.filter((edge) => edge.kind === "route");
    const rank = previous.length
      ? Math.max(
          ...(routes.length ? routes : previous).map((edge) =>
            assigned.get(edge.from)!,
          ),
        ) + 1
      : ranks.length;
    (ranks[rank] ??= []).push([root, ...(calls.get(id) ?? [])]);
    assigned.set(id, rank);
  }
  return ranks;
}

function arrangeNodes(
  ranks: ReturnType<typeof rankNodes>,
  columns: number,
  height: number,
) {
  const bands: { height: number; tracks: Span[][]; gap: number }[] = [];
  const groups: DiagramNode[][] = [];
  let number = 0;
  for (let start = 0; start < ranks.length; start += columns) {
    const band = bands.length;
    const row = ranks.slice(start, start + columns);
    const stacks = row.map((rank, index) => {
      const column = band % 2 ? columns - 1 - index : index;
      let top = 0;
      return rank.flatMap((group) => {
        const step = String(++number).padStart(2, "0");
        const members = group.map(([id, node], call) => ({
          id,
          node,
          column,
          band,
          first: top === 0 && call === 0,
          last: group === rank.at(-1) && call === group.length - 1,
          number: call ? step + "." + call : step,
          x: 0,
          y: top + call * (height + CALL_GAP),
        }));
        groups.push(members);
        top = members.at(-1)!.y + height + BRANCH_GAP;
        return members;
      });
    });
    const centers = stacks.map(
      (stack) =>
        stack.filter((node) => node.node.kind === "node").at(-1)?.y ?? 0,
    );
    const center = Math.max(...centers) / 2;
    let bottom = 0;
    stacks.forEach((stack, index) => {
      for (const node of stack) node.y += center - centers[index] / 2;
      bottom = Math.max(bottom, stack.at(-1)!.y + height);
    });
    bands.push({ height: bottom, tracks: [], gap: band ? 44 : 0 });
  }
  return { groups, bands };
}

interface Span {
  low: number;
  high: number;
}

function reserve(tracks: Span[][], start: number, end: number) {
  const low = Math.min(start, end);
  const high = Math.max(start, end);
  let track = tracks.findIndex((spans) =>
    spans.every((span) => high < span.low || low > span.high),
  );
  if (track < 0) track = tracks.push([]) - 1;
  tracks[track].push({ low, high });
  return track;
}

function portPoint(port: Port, height: number, gap = 0): Point {
  const { node, side, offset } = port;
  if (side === "top" || side === "bottom") {
    return {
      x: node.x + NODE_WIDTH / 2 + offset,
      y: node.y + (side === "top" ? -gap : height + gap),
    };
  }
  return {
    x: node.x + (side === "left" ? -gap : NODE_WIDTH + gap),
    y: node.y + height / 2 + offset,
  };
}

function roundedPath(points: Point[]) {
  const [start, ...turns] = points;
  return turns.reduce((path, turn, index) => {
    const next = turns[index + 1];
    if (!next) return `${path} L ${turn.x} ${turn.y}`;
    const previous = turns[index - 1] ?? start;
    const incoming = Math.hypot(turn.x - previous.x, turn.y - previous.y);
    const outgoing = Math.hypot(turn.x - next.x, turn.y - next.y);
    const radius = Math.min(14, incoming / 2, outgoing / 2);
    const beforeX = turn.x + ((previous.x - turn.x) * radius) / incoming;
    const beforeY = turn.y + ((previous.y - turn.y) * radius) / incoming;
    const afterX = turn.x + ((next.x - turn.x) * radius) / outgoing;
    const afterY = turn.y + ((next.y - turn.y) * radius) / outgoing;
    return `${path} L ${beforeX} ${beforeY} Q ${turn.x} ${turn.y} ${afterX} ${afterY}`;
  }, `M ${start.x} ${start.y}`);
}

function sidePosition(port: Port) {
  const distance = 34 + port.lane! * TRACK_GAP;
  return (
    port.node.x + (port.side === "left" ? -distance : NODE_WIDTH + distance)
  );
}

function trackEntry(port: Port, point: Point, trackY: number): Point[] {
  if (port.lane === undefined) return [{ x: point.x, y: trackY }];
  const laneX = sidePosition(port);
  return [
    { x: laneX, y: point.y },
    { x: laneX, y: trackY },
  ];
}

function parentPath([parent, ...calls]: DiagramNode[], height: number) {
  const last = calls.at(-1);
  if (!last) return [];
  const rail = parent.x - 12;
  const start = parent.y + height / 2 + 15;
  const branches = calls.map(({ x, y }) => {
    const end = y + height / 2 + 15;
    return `M ${rail} ${end - 9} Q ${rail} ${end} ${x} ${end}`;
  });
  return [
    `M ${parent.x} ${start} Q ${rail} ${start} ${rail} ${start + 10} V ${last.y + height / 2 + 6} ${branches.join(" ")}`,
  ];
}

function layoutRows(
  ranks: ReturnType<typeof rankNodes>,
  edges: DiagramEdge[],
  nodeHeight: number,
  columns: number,
  columnGap: number,
) {
  const { groups, bands } = arrangeNodes(ranks, columns, nodeHeight);
  const nodes = groups.flat();
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const ports = new Map<string, Port[]>();
  const lanes = Array.from({ length: columns }, () => ({
    left: [] as Span[][],
    right: [] as Span[][],
  }));

  function addPort(
    node: DiagramNode,
    side: Side,
    other: DiagramNode,
    lane?: number,
  ): Port {
    const key = side + "/" + node.id;
    const group = ports.get(key) ?? [];
    const port = {
      node,
      side,
      lane,
      order:
        side === "top" || side === "bottom"
          ? other.column
          : other.band - node.band ||
            (other.y - node.y) / bands[node.band].height,
      offset: 0,
      spacing: 0,
    };
    group.push(port);
    ports.set(key, group);
    return port;
  }

  const connections = edges.flatMap((edge) => {
    const from = byId.get(edge.from);
    const to = byId.get(edge.to);
    if (!from || !to) return [];
    const across = to.column - from.column;
    const down = to.band - from.band;
    const forward = edge.variant !== "rework";
    let start: Port;
    let end: Port;
    let track: number | undefined;
    const gap = bands[Math.max(from.band, to.band)];
    if (!down && Math.abs(across) === 1 && forward) {
      start = addPort(from, across > 0 ? "right" : "left", to);
      end = addPort(to, across > 0 ? "left" : "right", from);
    } else if (!across && down === 1 && from.last && to.first && forward) {
      start = addPort(from, "bottom", to);
      end = addPort(to, "top", from);
      gap.gap = Math.max(gap.gap, (edge.symbols?.length ?? 0) * 27 + 24);
    } else if (!across) {
      const side = from.column === 0 && columns > 1 ? "left" : "right";
      const lane = reserve(lanes[from.column][side], from.band, to.band);
      start = addPort(from, side, to, lane);
      end = addPort(to, side, from, lane);
    } else {
      track = reserve(gap.tracks, from.column, to.column);
      const enter = (node: DiagramNode, other: DiagramNode) => {
        if (node.band >= other.band && node.first)
          return addPort(node, "top", other);
        if (node.band === other.band - 1 && node.last)
          return addPort(node, "bottom", other);
        const side = node.column < other.column ? "right" : "left";
        const lane = reserve(
          lanes[node.column][side],
          node.band,
          Math.max(from.band, to.band),
        );
        return addPort(node, side, other, lane);
      };
      start = enter(from, to);
      end = enter(to, from);
    }
    return [{ edge, start, end, track }];
  });

  for (const group of ports.values()) {
    group.sort((first, second) => first.order - second.order);
    const vertical = group[0].side === "top" || group[0].side === "bottom";
    const span = (vertical ? NODE_WIDTH : nodeHeight) - 32;
    const spacing = Math.min(34, span / Math.max(1, group.length - 1));
    group.forEach((port, index) => {
      port.offset = (index - (group.length - 1) / 2) * spacing;
      port.spacing = spacing;
    });
  }

  let width = MARGIN;
  const lefts = lanes.map(({ left, right }, index) => {
    width += left.length * TRACK_GAP;
    const leftEdge = width;
    width +=
      NODE_WIDTH +
      right.length * TRACK_GAP +
      (index === columns - 1 ? MARGIN : columnGap);
    return leftEdge;
  });
  let height = MARGIN;
  const tops = bands.map((band) => {
    height += band.gap + band.tracks.length * TRACK_GAP;
    const top = height;
    height += band.height;
    return top;
  });
  height += MARGIN;
  for (const node of nodes) {
    node.x = lefts[node.column];
    node.y += tops[node.band];
  }

  const paths = connections.map(({ edge, start, end, track }) => {
    const source = portPoint(start, nodeHeight);
    const target = portPoint(end, nodeHeight, 2);
    const markerPoint = {
      x: (source.x + target.x) / 2,
      y: (source.y + target.y) / 2,
    };
    const vertical = start.node.column === end.node.column;
    let path: string;
    if (track !== undefined) {
      const band = Math.max(start.node.band, end.node.band);
      const trackY = tops[band] - (track + 1) * TRACK_GAP;
      const outgoing = trackEntry(start, source, trackY);
      const incoming = trackEntry(end, target, trackY);
      markerPoint.x = (outgoing.at(-1)!.x + incoming.at(-1)!.x) / 2;
      markerPoint.y = trackY;
      path = roundedPath([source, ...outgoing, ...incoming.reverse(), target]);
    } else if (start.lane !== undefined) {
      markerPoint.x = sidePosition(start);
      path = roundedPath([
        source,
        { x: markerPoint.x, y: source.y },
        { x: markerPoint.x, y: target.y },
        target,
      ]);
    } else if (vertical) {
      path = `M ${source.x} ${source.y} C ${source.x} ${markerPoint.y} ${target.x} ${markerPoint.y} ${target.x} ${target.y}`;
    } else {
      path = `M ${source.x} ${source.y} C ${markerPoint.x} ${source.y} ${markerPoint.x} ${target.y} ${target.x} ${target.y}`;
    }
    return {
      ...edge,
      path,
      markerPoint,
      vertical,
      hitWidth: Math.min(20, start.spacing, end.spacing),
    };
  });

  return {
    nodes,
    paths,
    parentPaths: groups.flatMap((group) => parentPath(group, nodeHeight)),
    width,
    height,
  };
}

export function layoutDossierDiagram(
  content: { nodes: Record<string, LayoutNode> },
  allEdges: DiagramEdge[],
  nodeHeight: number,
  availableWidth: number,
  fitHeight?: number,
) {
  const selfLoops = new Map<string, DiagramEdge[]>();
  const edges: DiagramEdge[] = [];
  for (const edge of allEdges) {
    if (edge.from !== edge.to) {
      edges.push(edge);
    } else if (Object.hasOwn(content.nodes, edge.from)) {
      const loops = selfLoops.get(edge.from) ?? [];
      loops.push(edge);
      selfLoops.set(edge.from, loops);
    }
  }
  const ranks = rankNodes(content.nodes, edges);
  const columnGap = Math.max(
    80,
    ...edges.map((edge) => 32 + (edge.symbols?.length ?? 0) * 27),
  );
  const capacity = Math.floor(
    (availableWidth - 2 * MARGIN + columnGap) / (NODE_WIDTH + columnGap),
  );
  const limit = Math.min(MAX_COLUMNS, ranks.length);
  let columns = Math.max(1, Math.min(limit, capacity));
  let layout = layoutRows(ranks, edges, nodeHeight, columns, columnGap);
  while (layout.width > availableWidth && columns > 2) {
    layout = layoutRows(ranks, edges, nodeHeight, --columns, columnGap);
  }
  if (fitHeight) {
    const scale = (candidate: typeof layout) =>
      Math.min(
        1,
        availableWidth / candidate.width,
        fitHeight / candidate.height,
      );
    for (let count = 1; count <= limit && scale(layout) < 1; count++) {
      if (count === columns) continue;
      const candidate = layoutRows(ranks, edges, nodeHeight, count, columnGap);
      if (scale(candidate) > scale(layout)) layout = candidate;
    }
  }
  return { ...layout, selfLoops };
}
