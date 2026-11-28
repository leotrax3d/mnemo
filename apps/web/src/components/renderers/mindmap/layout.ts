import {
  resolveNodeStyle,
  type MapLayout,
  type MindmapNode,
  type ResolvedNodeStyle,
} from "@mnemo/core";
import ELK from "elkjs/lib/elk.bundled.js";
import { type FlatNode, splitSides } from "@/lib/mindmap";

export const NODE_MAX_W = 240;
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

/** Labels wrap within the silhouette instead of widening the graph without bound. */
export function nodeSize(node: FlatNode, defaults: ResolvedNodeStyle) {
  const root = node.parentId === null;
  const { shape, icon } = resolveNodeStyle(node.style, defaults);
  const padding = PAD_X + (icon ? 19 : 0);
  const text = textWidth(node.label, root);
  const lines = Math.min(3, Math.max(1, Math.ceil(text / (NODE_MAX_W - padding))));
  const width = Math.max(root ? 120 : 88, Math.min(NODE_MAX_W, Math.ceil(text) + padding));
  const height = (root ? 28 : 20) + lines * LINE_H;
  if (shape === "circle") {
    const diameter = Math.min(NODE_MAX_W, Math.max(height * 1.35, width * 1.15));
    return { width: diameter, height: diameter };
  }
  if (shape === "diamond") return { width: width + 48, height: height + 44 };
  return { width, height };
}

export interface Placed {
  id: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

type Link = { source: string; target: string };

const elk = new ELK();
const LAYERED = {
  "elk.algorithm": "layered",
  "elk.layered.spacing.nodeNodeBetweenLayers": "72",
  "elk.spacing.nodeNode": "26",
  "elk.layered.considerModelOrder.strategy": "NODES_AND_EDGES",
  "elk.layered.nodePlacement.strategy": "BRANDES_KOEPF",
  "elk.layered.crossingMinimization.forceNodeModelOrder": "true",
};

/** Layered trees and balanced radial branches stay stable; organic uses a seeded force layout. */
export async function layoutMindmap(
  root: MindmapNode,
  nodes: FlatNode[],
  edges: Link[],
  layout: MapLayout,
  defaults: ResolvedNodeStyle,
): Promise<Placed[]> {
  if (typeof document !== "undefined" && document.fonts) await document.fonts.ready;
  const sizes = new Map(nodes.map((node) => [node.id, nodeSize(node, defaults)]));

  async function place(members: FlatNode[], layoutOptions: Record<string, string>) {
    const ids = new Set(members.map(({ id }) => id));
    const graph = await elk.layout({
      id: "mindmap",
      layoutOptions,
      children: members.map(({ id }) => ({ id, ...sizes.get(id) })),
      edges: edges
        .filter((edge) => ids.has(edge.source) && ids.has(edge.target))
        .map((edge, i) => ({ id: `edge-${i}`, sources: [edge.source], targets: [edge.target] })),
    });
    const origin = graph.children?.find(({ id }) => id === root.id);
    const ox = (origin?.x ?? 0) + (origin?.width ?? 0) / 2;
    const oy = (origin?.y ?? 0) + (origin?.height ?? 0) / 2;
    return (graph.children ?? []).flatMap((node): Placed[] => {
      const size = sizes.get(node.id);
      return size ? [{ id: node.id, x: (node.x ?? 0) - ox, y: (node.y ?? 0) - oy, ...size }] : [];
    });
  }

  if (layout === "organic") {
    return place(nodes, {
      "elk.algorithm": "org.eclipse.elk.stress",
      "elk.stress.desiredEdgeLength": "140",
      "elk.randomSeed": "1",
    });
  }
  if (layout !== "radial") {
    return place(nodes, { ...LAYERED, "elk.direction": layout === "tree-down" ? "DOWN" : "RIGHT" });
  }

  const branches = splitSides(root);
  const sideById = new Map<string, "left" | "right">();
  for (const node of nodes) {
    if (node.parentId === null) continue;
    const side =
      (node.parentId === root.id ? branches.get(node.id) : sideById.get(node.parentId)) ?? "right";
    sideById.set(node.id, side);
  }
  const [right, left] = await Promise.all(
    (["right", "left"] as const).map((side) =>
      place(
        nodes.filter(({ id }) => id === root.id || sideById.get(id) === side),
        { ...LAYERED, "elk.direction": side === "right" ? "RIGHT" : "LEFT" },
      ),
    ),
  );
  return [...(right ?? []), ...(left ?? []).filter(({ id }) => id !== root.id)];
}
