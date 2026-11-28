import type { MindmapNode } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { addedIds, findNode, nodeIds, outline, splitSides, visibleTree } from "./mindmap";

const leaf = (id: string): MindmapNode => ({ id, label: id.toUpperCase(), children: [] });
const root: MindmapNode = {
  id: "r",
  label: "Root",
  children: [
    { id: "a", label: "A", note: "first", children: [leaf("a1"), leaf("a2"), leaf("a3")] },
    leaf("b"),
    leaf("c"),
  ],
};

describe("mind map helpers", () => {
  it("flattens visible nodes and edges", () => {
    const { nodes, edges } = visibleTree(root, new Set());
    expect(nodes.map((n) => n.id)).toEqual(["r", "a", "a1", "a2", "a3", "b", "c"]);
    expect(edges).toContainEqual({ id: "a-a1", source: "a", target: "a1" });
    expect(nodes.find((n) => n.id === "a")).toMatchObject({ depth: 1, childCount: 3 });
  });

  it("hides children of collapsed nodes", () => {
    const { nodes } = visibleTree(root, new Set(["a", "b"]));
    expect(nodes.map((n) => n.id)).toEqual(["r", "a", "b", "c"]);
    expect(nodes.find((n) => n.id === "a")?.collapsed).toBe(true);
    // A leaf can't be collapsed.
    expect(nodes.find((n) => n.id === "b")?.collapsed).toBe(false);
  });

  it("rotates workspace hues by branch and preserves inheritance when a branch collapses", () => {
    const styled = {
      ...root,
      children: root.children.map((node) =>
        node.id === "a" ? { ...node, color: "teal" as const } : node,
      ),
    };
    const expanded = visibleTree(styled, new Set(), "blue").nodes;
    expect(expanded.find(({ id }) => id === "r")?.hue).toBe("blue");
    expect(expanded.find(({ id }) => id === "a1")?.hue).toBe("teal");
    const b = expanded.find(({ id }) => id === "b")?.hue;
    expect(b).toBeDefined();
    expect(b).not.toBe(expanded.find(({ id }) => id === "c")?.hue);
    expect(
      visibleTree(styled, new Set(["a"]), "blue").nodes.find(({ id }) => id === "b")?.hue,
    ).toBe(b);
  });

  it("reports added node ids", () => {
    const before = nodeIds(root);
    const after = new Set([...before, "new1"]);
    expect(addedIds(before, after)).toEqual(["new1"]);
    expect(addedIds(null, after)).toEqual([]);
  });

  it("finds nodes and writes an outline", () => {
    expect(findNode(root, "a2")?.label).toBe("A2");
    expect(findNode(root, "zz")).toBeNull();
    expect(outline(findNode(root, "a") as MindmapNode)).toBe("- A: first\n  - A1\n  - A2\n  - A3");
  });

  it("balances root children across both sides", () => {
    const sides = splitSides(root);
    expect(sides.get("a")).toBe("right");
    expect(sides.get("b")).toBe("left");
    expect(sides.get("c")).toBe("left");
  });
});
