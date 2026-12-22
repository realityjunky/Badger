import { describe, expect, it } from "vitest";
import {
  layoutDossierDiagram,
  NODE_WIDTH,
  type DiagramEdge,
  type LayoutNode,
} from "../src/pages/working-dossier/dossier-diagram-layout.js";

function steps(...ids: string[]): Record<string, LayoutNode> {
  return Object.fromEntries(
    ids.map((id, order) => [id, { label: id, kind: "node", order }]),
  );
}

function route(
  from: string,
  to: string,
  variant: DiagramEdge["variant"] = "next",
): DiagramEdge {
  return { id: from + "-" + to, label: to, from, to, kind: "route", variant };
}

const height = 90;

describe("shared workflow diagram", () => {
  it("stacks alternatives between their fork and join and keeps calls beneath their owner", () => {
    const nodes = steps("start", "draft", "review", "finish");
    nodes.check = {
      label: "Check",
      kind: "required-skill-call",
      parent: "draft",
      order: 9,
    };
    const edges = [
      route("start", "draft"),
      route("start", "review", "optional"),
      route("draft", "finish"),
      route("review", "finish"),
      route("finish", "start", "rework"),
      { ...route("draft", "review", "documented"), kind: "interface" as const },
    ];
    const layout = layoutDossierDiagram({ nodes }, edges, height, 950);
    const [start, draft, check, review, finish] = layout.nodes;
    expect(start.x).toBeLessThan(draft.x);
    expect(review.x).toBe(draft.x);
    expect(finish.x).toBeGreaterThan(review.x);
    expect(check.x).toBe(draft.x);
    expect(check.y).toBeGreaterThan(draft.y + height);
    expect(review.y).toBeGreaterThan(check.y + height);
    expect(layout.parentPaths).toHaveLength(1);
    expect(layout.paths).toHaveLength(edges.length);
    expect(
      layoutDossierDiagram(
        { nodes: Object.fromEntries(Object.entries(nodes).reverse()) },
        edges,
        height,
        950,
      ),
    ).toEqual(layout);
  });

  it("folds a sequence to the available width, even before routes exist", () => {
    const nodes = steps("one", "two", "three", "four", "five", "six");
    const layout = layoutDossierDiagram({ nodes }, [], height, 800);
    const [first, second, third, fourth, fifth, sixth] = layout.nodes;
    expect(layout.width).toBeLessThanOrEqual(800);
    expect(third.x).toBeGreaterThan(second.x);
    expect(third.y).toBe(first.y);
    expect(fourth.x).toBe(third.x);
    expect(fourth.y).toBeGreaterThan(third.y + height);
    expect(fifth.x).toBeLessThan(fourth.x);
    expect(sixth.x).toBe(first.x);
    const mobile = layoutDossierDiagram({ nodes }, [], height, 300);
    expect(mobile.width).toBeLessThanOrEqual(300);
    expect(new Set(mobile.nodes.map((node) => node.x)).size).toBe(1);
    expect(new Set(mobile.nodes.map((node) => node.y)).size).toBe(6);
  });

  it("uses more columns for a readable overview on narrow screens", () => {
    const nodes = steps(
      ...Array.from({ length: 12 }, (_, index) => String(index)),
    );
    const fullSize = layoutDossierDiagram({ nodes }, [], height, 320);
    const overview = layoutDossierDiagram({ nodes }, [], height, 320, 520);
    const scale = Math.min(320 / overview.width, 520 / overview.height);
    expect(scale).toBeGreaterThan(520 / fullSize.height);
    expect(overview.nodes.map((node) => node.id)).toEqual(
      fullSize.nodes.map((node) => node.id),
    );
  });

  it("keeps a wide map folded when many handoffs need extra space", () => {
    const ids = Array.from({ length: 24 }, (_, index) => "step-" + index);
    const nodes = steps(...ids);
    const edges = ids
      .slice(1)
      .flatMap((id, index) => [
        route(ids[index], id),
        { ...route(ids[0], id, "documented"), kind: "interface" as const },
      ]);
    const layout = layoutDossierDiagram({ nodes }, edges, height, 980);
    expect(new Set(layout.nodes.map((node) => node.x)).size).toBeGreaterThan(1);
    expect(new Set(layout.nodes.map((node) => node.y)).size).toBeGreaterThan(1);
    expect(layout.paths).toHaveLength(edges.length);
  });

  it("keeps self-loops on their node without changing spacing or folding", () => {
    const nodes = steps("one", "two", "three");
    const arrows = [route("one", "two"), route("two", "three")];
    const loops: DiagramEdge[] = [
      route("two", "two", "rework"),
      {
        ...route("two", "two", "documented"),
        kind: "interface",
        symbols: ["artifact", "hook", "pause"],
      },
    ];
    for (const width of [300, 720]) {
      const layout = layoutDossierDiagram(
        { nodes },
        [...arrows, ...loops, route("missing", "missing")],
        height,
        width,
      );
      expect(layout).toEqual({
        ...layoutDossierDiagram({ nodes }, arrows, height, width),
        selfLoops: new Map([["two", loops]]),
      });
    }
  });

  it("separates parallel arrows, retries and jumps over several rows", () => {
    const nodes = steps(
      "one",
      "two",
      "three",
      "four",
      "five",
      "six",
      "seven",
      "eight",
      "nine",
    );
    const ids = Object.keys(nodes);
    const edges: DiagramEdge[] = [
      ...ids.slice(1).map((id, index) => route(ids[index], id)),
      { ...route("one", "two", "documented"), kind: "interface" },
      route("eight", "two", "rework"),
      route("one", "eight", "optional"),
      route("nine", "missing"),
    ];
    for (const width of [310, 650, 1200]) {
      const layout = layoutDossierDiagram({ nodes }, edges, height, width);
      expect(new Set(layout.paths.map((edge) => edge.path)).size).toBe(
        edges.length - 1,
      );
      for (const { path, markerPoint } of layout.paths) {
        expect(path).not.toMatch(/NaN|Infinity/);
        expect(markerPoint.x).toBeGreaterThan(0);
        expect(markerPoint.x).toBeLessThan(layout.width);
        expect(markerPoint.y).toBeGreaterThan(0);
        expect(markerPoint.y).toBeLessThan(layout.height);
        for (const { x, y } of layout.nodes) {
          expect(
            markerPoint.x < x ||
              markerPoint.x > x + NODE_WIDTH ||
              markerPoint.y < y ||
              markerPoint.y > y + height,
          ).toBe(true);
        }
      }
    }
  });
});
