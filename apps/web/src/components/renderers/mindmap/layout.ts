import type { MindmapNode } from "@mnemo/core";
import ELK from "elkjs/lib/elk.bundled.js";
import type { FlatNode } from "@/lib/mindmap";
import { splitSides } from "@/lib/mindmap";

export const NODE_MAX_W = 240;
/** Horizontal padding + border, plus slack so a label never wraps by a pixel. */
const PAD_X = 46;
const LINE_H = 20;

let ctx: CanvasRenderingContext2D | null | undefined;
function textWidth(text: string, root: boolean): number {
  if (ctx === undefined)
    ctx =
      typeof document === "undefined" ? null : document.createElement("canvas").getContext("2d");
  if (!ctx) return text.length * 7.5;
  ctx.font = `${root ? 600 : 500} ${root ? 15 : 14}px Geist, ui-sans-serif, system-ui, sans-serif`;
  return ctx.measureText(text).width;
}

/** Pill size for a label: one line up to NODE_MAX_W, then wraps. */
export function nodeSize(label: string, root: boolean): { width: number; height: number } {
  const text = textWidth(label, root);
  const inner = NODE_MAX_W - PAD_X;
  const lines = Math.max(1, Math.ceil(text / inner));
  const width = Math.max(
    root ? 120 : 88,
    Math.min(NODE_MAX_W, Math.ceil(text) + PAD_X + (root ? 12 : 0)),
  );
  const height = (root ? 28 : 20) + lines * LINE_H;
  return { width, height };
}

export interface Placed {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
  side: "left" | "right" | "root";
}

const elk = new ELK();
const OPTIONS = {
  "elk.algorithm": "layered",
  "elk.layered.spacing.nodeNodeBetweenLayers": "72",
  "elk.spacing.nodeNode": "20",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.crossingMinimization.forceNodeModelOrder": "true",
};

/**
 * Lays out the visible tree with ELK: root in the middle, its branches split left and right
 * (one layered run per side), so the map grows outwards like the mockup.
 */
export async function layoutMindmap(
  root: MindmapNode,
  nodes: FlatNode[],
  edges: { source: string; target: string }[],
): Promise<Placed[]> {
  // Measure with the real font, not a fallback that is still loading.
  if (typeof document !== "undefined" && document.fonts) await document.fonts.ready;
  const sides = splitSides(root);
  const sideOf = new Map<string, "left" | "right">();
  const byId = new Map(nodes.map((n) => [n.id, n]));
  for (const n of nodes) {
    if (n.parentId === null) continue;
    sideOf.set(
      n.id,
      n.parentId === root.id ? (sides.get(n.id) ?? "right") : (sideOf.get(n.parentId) ?? "right"),
    );
  }
  const sizes = new Map(nodes.map((n) => [n.id, nodeSize(n.label, n.parentId === null)]));

  const run = async (side: "left" | "right") => {
    const members = nodes.filter((n) => n.parentId === null || sideOf.get(n.id) === side);
    const ids = new Set(members.map((n) => n.id));
    const graph = await elk.layout({
      id: side,
      layoutOptions: { ...OPTIONS, "elk.direction": side === "right" ? "RIGHT" : "LEFT" },
      children: members.map((n) => ({ id: n.id, ...sizes.get(n.id) })),
      edges: edges
        .filter((e) => ids.has(e.source) && ids.has(e.target))
        .map((e, i) => ({ id: `${side}${i}`, sources: [e.source], targets: [e.target] })),
    });
    const out = new Map<string, { x: number; y: number }>();
    graph.children?.forEach((c) => out.set(c.id, { x: c.x ?? 0, y: c.y ?? 0 }));
    // Put the root's center at (0, 0).
    const r = out.get(root.id) ?? { x: 0, y: 0 };
    const rs = sizes.get(root.id) ?? { width: 0, height: 0 };
    for (const [id, p] of out)
      out.set(id, { x: p.x - r.x - rs.width / 2, y: p.y - r.y - rs.height / 2 });
    return out;
  };

  const [right, left] = await Promise.all([run("right"), run("left")]);
  return nodes.flatMap((n): Placed[] => {
    const side = n.parentId === null ? "root" : (sideOf.get(n.id) ?? "right");
    const p = side === "left" ? left.get(n.id) : right.get(n.id);
    const s = sizes.get(n.id);
    if (!p || !s || !byId.has(n.id)) return [];
    return [{ id: n.id, x: p.x, y: p.y, ...s, side }];
  });
}
