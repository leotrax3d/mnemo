import { describe, expect, it } from "vitest";
import {
  EdgeStyleSchema,
  NodeStyleSchema,
  ObjectStyleSchema,
  VISUAL_THEMES,
  resolveEdgeStyle,
  resolveNodeStyle,
  resolveObjectStyle,
} from "./styles.js";

describe("visual styles", () => {
  it("keeps persisted styles sparse and uses clean defaults for old objects", () => {
    expect(ObjectStyleSchema.parse({})).toEqual({});
    expect(resolveObjectStyle()).toEqual({
      theme: "clean",
      layout: "radial",
      canvas: "plain",
      stroke: "smooth",
      edge: { line: "solid", weight: "thin", ends: "none", shape: "curved", animated: false },
      node: { shape: "pill", fill: "soft", emphasis: "normal" },
    });
  });

  it("provides distinct style defaults for the other themes", () => {
    expect(resolveObjectStyle({ theme: "bold" })).toMatchObject({
      edge: { weight: "bold" },
      node: { fill: "solid" },
    });
    expect(resolveObjectStyle({ theme: "sketch" })).toMatchObject({
      stroke: "rough",
      layout: "organic",
    });
    expect(resolveObjectStyle({ theme: "blueprint" })).toMatchObject({
      canvas: "grid",
      edge: { line: "dashed" },
      node: { fill: "outline" },
    });
  });

  it.each(VISUAL_THEMES)("keeps every %s theme's defaults schema-valid", (theme) => {
    const resolved = resolveObjectStyle({ theme });
    expect(EdgeStyleSchema.parse(resolved.edge)).toEqual(resolved.edge);
    expect(NodeStyleSchema.parse(resolved.node)).toEqual(resolved.node);
  });

  it("applies element overrides after object defaults and the theme", () => {
    const object = resolveObjectStyle({
      theme: "blueprint",
      layout: "tree-down",
      edge: { animated: true, ends: "arrow" },
      node: { shape: "diamond", icon: "lightbulb" },
    });
    expect(object.layout).toBe("tree-down");
    expect(resolveEdgeStyle({ animated: false, shape: "straight" }, object.edge)).toEqual({
      line: "dashed",
      weight: "thin",
      ends: "arrow",
      shape: "straight",
      animated: false,
    });
    expect(resolveNodeStyle({ fill: "soft", emphasis: "highlight" }, object.node)).toEqual({
      shape: "diamond",
      fill: "soft",
      emphasis: "highlight",
      icon: "lightbulb",
    });
    expect(resolveObjectStyle({ theme: "blueprint" }).edge.animated).toBe(false);
  });

  it("rejects custom CSS, unknown icons, and unsupported style values", () => {
    expect(ObjectStyleSchema.safeParse({ theme: "neon" }).success).toBe(false);
    expect(ObjectStyleSchema.safeParse({ layout: "freeform" }).success).toBe(false);
    expect(EdgeStyleSchema.safeParse({ strokeWidth: 8 }).success).toBe(false);
    expect(EdgeStyleSchema.safeParse({ line: "wavy" }).success).toBe(false);
    expect(NodeStyleSchema.safeParse({ icon: "unlisted-icon" }).success).toBe(false);
    expect(NodeStyleSchema.safeParse({ fill: "#f00" }).success).toBe(false);
  });
});
