import { describe, expect, it } from "vitest";
import { NotFoundError, ValidationError } from "./errors.js";
import { fixture } from "./fixtures/index.js";
import {
  addItems,
  fillItemIds,
  itemCount,
  moveMindmapNode,
  removeItems,
  updateItems,
} from "./items.js";
import { LearningObjectSchema, type LearningObject } from "./schemas.js";
import { newId, isId, slugify } from "./ids.js";
import { toStableJson } from "./stable-json.js";
import { objectText } from "./text.js";
import type { ObjectType } from "./object-types.js";

const NOW = new Date("2026-11-26T12:00:00.000Z");
const load = (type: ObjectType): LearningObject => LearningObjectSchema.parse(fixture(type));

describe("ids", () => {
  it("generates 10-char alphanumeric ids", () => {
    const id = newId();
    expect(id).toMatch(/^[A-Za-z0-9]{10}$/);
    expect(isId(id)).toBe(true);
    expect(new Set(Array.from({ length: 500 }, newId)).size).toBe(500);
  });
  it("rejects path-like ids", () => {
    for (const bad of ["", "..", "a/b", "a\\b", "a.json", "x".repeat(41)])
      expect(isId(bad)).toBe(false);
  });
  it("slugifies names", () => {
    expect(slugify("Biologie für Anfänger!")).toBe("biologie-fur-anfanger");
    expect(slugify("   ")).toBe("workspace");
    expect(slugify("../../etc")).toBe("etc");
  });
});

describe("addItems", () => {
  it("appends cards and generates missing ids", () => {
    const { object, ids } = addItems(
      load("deck"),
      [
        { front: "Q?", back: "A" },
        { id: "own", front: "Q2", back: "B" },
      ],
      NOW,
    );
    if (object.type !== "deck") throw new Error("type");
    expect(object.cards).toHaveLength(6);
    expect(ids[0]).toMatch(/^[A-Za-z0-9]{10}$/);
    expect(ids[1]).toBe("own");
    expect(object.cards.at(-1)?.id).toBe("own");
    expect(object.updatedAt).toBe(NOW.toISOString());
  });

  it("inserts at a position", () => {
    const { object } = addItems(
      load("sheet"),
      [{ id: "s0", heading: "Intro", markdown: "" }],
      NOW,
      0,
    );
    if (object.type !== "sheet") throw new Error("type");
    expect(object.sections.map((s) => s.id)).toEqual(["s0", "s1", "s2", "s3"]);
  });

  it("rejects invalid items with an indexed path", () => {
    // The path is relative to the request (items[i]), not to the merged list (cards[4]).
    expect(() => addItems(load("deck"), [{ front: "" }], NOW)).toThrow(/^items\[0\]\.front: empty/);
    expect(() =>
      addItems(load("deck"), [{ front: "Q?", back: "A" }, { front: "Q2?" }], NOW),
    ).toThrow(/^items\[1\]\.back: empty/);
  });

  it("rejects duplicate ids", () => {
    expect(() => addItems(load("vocab"), [{ id: "v1", term: "x", translation: "y" }], NOW)).toThrow(
      /duplicate/,
    );
  });

  it("adds mind-map nodes under a parent", () => {
    const { object, ids } = addItems(load("mindmap"), [{ parentId: "n2", label: "Sugar" }], NOW);
    if (object.type !== "mindmap") throw new Error("type");
    expect(object.root.children[1]?.children.at(-1)).toMatchObject({
      id: ids[0],
      label: "Sugar",
      children: [],
    });
  });

  it("fails on an unknown mind-map parent", () => {
    expect(() => addItems(load("mindmap"), [{ parentId: "zz", label: "x" }], NOW)).toThrow(
      NotFoundError,
    );
  });
});

describe("updateItems", () => {
  it("merges patches by id", () => {
    const { object } = updateItems(load("vocab"), [{ id: "v2", translation: "the fork" }], NOW);
    if (object.type !== "vocab") throw new Error("type");
    expect(object.entries[1]).toMatchObject({ id: "v2", term: "Gabel", translation: "the fork" });
  });

  it("re-validates the merged item", () => {
    expect(() => updateItems(load("quiz"), [{ id: "q1", answer: 9 }], NOW)).toThrow(
      ValidationError,
    );
  });

  it("reports unknown ids", () => {
    expect(() => updateItems(load("deck"), [{ id: "nope", front: "x" }], NOW)).toThrow(
      /items\[0\]\.id: item "nope" not found/,
    );
  });

  it("rejects unknown fields", () => {
    expect(() => updateItems(load("deck"), [{ id: "c1", html: "x" }], NOW)).toThrow(
      ValidationError,
    );
  });

  it("renames mind-map nodes", () => {
    const { object } = updateItems(load("mindmap"), [{ id: "n11", label: "Photolysis" }], NOW);
    if (object.type !== "mindmap") throw new Error("type");
    expect(object.root.children[0]?.children[0]?.label).toBe("Photolysis");
  });

  it("adds visual overrides, preserves them on rename and clears each field explicitly", () => {
    const annotated = addItems(
      load("mindmap"),
      [
        {
          id: "style-node",
          parentId: "n2",
          label: "Compare",
          color: "teal",
          style: { shape: "diamond", icon: "check" },
          edgeStyle: { ends: "arrow" },
        },
      ],
      NOW,
    ).object;
    const edited = updateItems(
      annotated,
      [{ id: "style-node", label: "Compare results", style: { shape: "note" } }],
      NOW,
    ).object;
    if (edited.type !== "mindmap") throw new Error("type");
    expect(edited.root.children[1]?.children.at(-1)).toMatchObject({
      label: "Compare results",
      color: "teal",
      style: { shape: "note" },
      edgeStyle: { ends: "arrow" },
    });
    expect(() => updateItems(edited, [{ id: "style-node", color: "#0ff" }], NOW)).toThrow(
      ValidationError,
    );
    const cleared = updateItems(
      edited,
      [{ id: "style-node", color: null, style: null, edgeStyle: null }],
      NOW,
    ).object;
    if (cleared.type !== "mindmap") throw new Error("type");
    expect(cleared.root.children[1]?.children.at(-1)?.color).toBeUndefined();
    expect(cleared.root.children[1]?.children.at(-1)?.style).toBeUndefined();
    expect(cleared.root.children[1]?.children.at(-1)?.edgeStyle).toBeUndefined();
  });
});

describe("removeItems", () => {
  it("removes by id", () => {
    const { object } = removeItems(load("quiz"), ["q2", "q4"], NOW);
    if (object.type !== "quiz") throw new Error("type");
    expect(object.questions.map((q) => q.id)).toEqual(["q1", "q3"]);
  });

  it("fails without changing anything on unknown ids", () => {
    const deck = load("deck");
    expect(() => removeItems(deck, ["c1", "zz"], NOW)).toThrow(NotFoundError);
    expect(itemCount(deck)).toBe(4);
  });

  it("removes mind-map subtrees but never the root", () => {
    const { object } = removeItems(load("mindmap"), ["n1"], NOW);
    expect(itemCount(object)).toBe(3);
    expect(() => removeItems(load("mindmap"), ["root"], NOW)).toThrow(/root/);
  });
});

describe("moveMindmapNode", () => {
  const labels = (o: LearningObject) =>
    o.type === "mindmap" ? o.root.children.map((c) => [c.id, c.children.map((g) => g.id)]) : [];

  it("moves a subtree under another parent at a position", () => {
    const { object, ids } = moveMindmapNode(load("mindmap"), "n2", "n1", NOW, 0);
    expect(ids).toEqual(["n2"]);
    expect(labels(object)).toEqual([["n1", ["n2", "n11", "n12"]]]);
    expect(object.updatedAt).toBe(NOW.toISOString());
  });

  it("appends when no position is given", () => {
    expect(labels(moveMindmapNode(load("mindmap"), "n11", "n2", NOW).object)).toEqual([
      ["n1", ["n12"]],
      ["n2", ["n21", "n11"]],
    ]);
  });

  it("rejects the root, cycles, unknown ids and other types", () => {
    const map = load("mindmap");
    expect(() => moveMindmapNode(map, "root", "n1", NOW)).toThrow(ValidationError);
    expect(() => moveMindmapNode(map, "n1", "n11", NOW)).toThrow(/own subtree/);
    expect(() => moveMindmapNode(map, "zz", "n1", NOW)).toThrow(NotFoundError);
    expect(() => moveMindmapNode(map, "n1", "zz", NOW)).toThrow(/parentId/);
    expect(() => moveMindmapNode(load("deck"), "c1", "c2", NOW)).toThrow(/has no nodes/);
  });
});

describe("fillItemIds", () => {
  it("fills nested mind-map ids", () => {
    const raw = fillItemIds("mindmap", { root: { label: "R", children: [{ label: "A" }] } }) as {
      root: { id: string; children: { id: string }[] };
    };
    expect(isId(raw.root.id)).toBe(true);
    expect(isId(raw.root.children[0]?.id)).toBe(true);
  });
});

describe("toStableJson", () => {
  it("orders keys deterministically with id/type first", () => {
    const a = toStableJson({ zeta: 1, type: "deck", id: "x", alpha: { b: 1, a: 2 } });
    const b = toStableJson({ alpha: { a: 2, b: 1 }, id: "x", type: "deck", zeta: 1 });
    expect(a).toBe(b);
    expect(a.indexOf('"id"')).toBeLessThan(a.indexOf('"type"'));
    expect(a.indexOf('"type"')).toBeLessThan(a.indexOf('"alpha"'));
    expect(a.endsWith("}\n")).toBe(true);
  });

  it("round-trips every fixture", () => {
    for (const type of ["deck", "vocab", "mindmap", "sheet", "quiz", "animation"] as const) {
      const obj = load(type);
      expect(LearningObjectSchema.parse(JSON.parse(toStableJson(obj)))).toEqual(obj);
    }
  });
});

describe("objectText", () => {
  it("includes item content", () => {
    expect(objectText(load("deck"))).toContain("mitochondrion");
    expect(objectText(load("mindmap"))).toContain("Calvin cycle");
    expect(objectText(load("quiz"))).toContain("tRNA");
  });
});
