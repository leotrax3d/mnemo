import { resolveObjectStyle, type MapLayout, type MindmapNode } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { visibleTree } from "@/lib/mindmap";
import { layoutMindmap, nodeSize } from "./layout";

const root: MindmapNode = {
  id: "r",
  label: "Root",
  children: [
    { id: "a", label: "Left/right", children: [] },
    { id: "b", label: "Other", children: [{ id: "c", label: "Leaf", children: [] }] },
  ],
};

const tree = visibleTree(root, new Set());
const defaults = resolveObjectStyle().node;
const layouts: MapLayout[] = ["radial", "tree-right", "tree-down", "organic"];

describe("mind-map layout presets", () => {
  it.each(layouts)("places every node with finite geometry in %s mode", async (layout) => {
    const placed = await layoutMindmap(root, tree.nodes, tree.edges, layout, defaults);
    expect(placed.map(({ id }) => id).sort()).toEqual(["a", "b", "c", "r"]);
    expect(
      placed.every(
        ({ x, y, width, height }) =>
          [x, y, width, height].every(Number.isFinite) && width > 0 && height > 0,
      ),
    ).toBe(true);
  });

  it("arranges a downward tree and makes circular nodes square", async () => {
    const [first] = tree.nodes;
    if (!first) throw new Error("root node missing");
    const circle = nodeSize({ ...first, style: { shape: "circle" } }, defaults);
    expect(circle.width).toBe(circle.height);
    const placed = await layoutMindmap(root, tree.nodes, tree.edges, "tree-down", defaults);
    const anchor = placed.find(({ id }) => id === root.id);
    expect(placed.filter(({ id }) => id !== root.id).every(({ y }) => y > (anchor?.y ?? 0))).toBe(
      true,
    );
  });
});
