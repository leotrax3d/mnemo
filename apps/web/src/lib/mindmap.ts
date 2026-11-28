import {
  PALETTE_HUES,
  type EdgeStyle,
  type MindmapNode,
  type NodeStyle,
  type PaletteHue,
} from "@mnemo/core";

export interface FlatNode {
  id: string;
  label: string;
  note?: string | undefined;
  hue: PaletteHue;
  color?: PaletteHue;
  style?: NodeStyle;
  edgeStyle?: EdgeStyle;
  depth: number;
  parentId: string | null;
  childCount: number;
  /** Has children that are hidden because this node is collapsed. */
  collapsed: boolean;
}

/** Visible nodes (children of collapsed nodes are skipped) and parent → child edges. */
export function visibleTree(
  root: MindmapNode,
  collapsed: ReadonlySet<string>,
  baseHue: PaletteHue = "blue",
): { nodes: FlatNode[]; edges: { id: string; source: string; target: string }[] } {
  const nodes: FlatNode[] = [];
  const edges: { id: string; source: string; target: string }[] = [];
  const rootHue = root.color ?? baseHue;
  const hueIndex = PALETTE_HUES.indexOf(rootHue);
  const visit = (
    n: MindmapNode,
    depth: number,
    parentId: string | null,
    inheritedHue: PaletteHue,
  ) => {
    const hue = n.color ?? inheritedHue;
    const isCollapsed = collapsed.has(n.id) && n.children.length > 0;
    nodes.push({
      id: n.id,
      label: n.label,
      note: n.note,
      hue,
      color: n.color,
      style: n.style,
      edgeStyle: n.edgeStyle,
      depth,
      parentId,
      childCount: n.children.length,
      collapsed: isCollapsed,
    });
    if (parentId) edges.push({ id: `${parentId}-${n.id}`, source: parentId, target: n.id });
    if (!isCollapsed)
      n.children.forEach((child, branch) => {
        // Rotate four distinct branch hues around the root hue. Hidden nodes never change the rotation.
        const rotated =
          PALETTE_HUES[(hueIndex + ((branch % 4) + 1) * 5) % PALETTE_HUES.length] ?? rootHue;
        visit(child, depth + 1, n.id, depth === 0 ? rotated : hue);
      });
  };
  visit(root, 0, null, rootHue);
  return { nodes, edges };
}

export function nodeIds(root: MindmapNode): Set<string> {
  const ids = new Set<string>();
  const visit = (n: MindmapNode) => {
    ids.add(n.id);
    n.children.forEach(visit);
  };
  visit(root);
  return ids;
}

/** IDs in `next` that weren't in `prev` (nodes to flash). Empty on first render. */
export function addedIds(prev: ReadonlySet<string> | null, next: ReadonlySet<string>): string[] {
  if (!prev) return [];
  return [...next].filter((id) => !prev.has(id));
}

export function findNode(root: MindmapNode, id: string): MindmapNode | null {
  if (root.id === id) return root;
  for (const c of root.children) {
    const hit = findNode(c, id);
    if (hit) return hit;
  }
  return null;
}

/** Labels of a node and its descendants as an indented outline (for "Make cards"). */
export function outline(node: MindmapNode, depth = 0): string {
  const line = `${"  ".repeat(depth)}- ${node.label}${node.note ? `: ${node.note}` : ""}`;
  return [line, ...node.children.map((c) => outline(c, depth + 1))].join("\n");
}

/**
 * Left/right split for a radial-ish layout: the root's children alternate sides, balancing the
 * number of descendants. Returns the side per direct child id.
 */
export function splitSides(root: MindmapNode): Map<string, "left" | "right"> {
  const size = (n: MindmapNode): number => 1 + n.children.reduce((s, c) => s + size(c), 0);
  const sides = new Map<string, "left" | "right">();
  let left = 0;
  let right = 0;
  root.children.forEach((c) => {
    const s = size(c);
    if (right <= left) {
      sides.set(c.id, "right");
      right += s;
    } else {
      sides.set(c.id, "left");
      left += s;
    }
  });
  return sides;
}
