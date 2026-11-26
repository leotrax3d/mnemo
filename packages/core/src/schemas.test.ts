import { describe, expect, it } from "vitest";
import { formatZodError } from "./errors.js";
import { fixture } from "./fixtures/index.js";
import { OBJECT_TYPES, type ObjectType } from "./object-types.js";
import { LearningObjectSchema, OBJECT_SCHEMAS, WorkspaceSchema } from "./schemas.js";

function errorOf(input: unknown): string {
  const res = LearningObjectSchema.safeParse(input);
  if (res.success) throw new Error("expected a validation error");
  return formatZodError(res.error);
}

describe("valid fixtures", () => {
  it.each(OBJECT_TYPES)("%s parses with its own schema and the union", (type) => {
    const input = fixture(type);
    expect(OBJECT_SCHEMAS[type].safeParse(input).success).toBe(true);
    const parsed = LearningObjectSchema.parse(input);
    expect(parsed.type).toBe(type);
    expect(parsed.id).toBe(input.id);
  });

  it("fills defaults", () => {
    const deck = fixture("deck");
    delete deck.tags;
    delete deck.sourceRefs;
    const cards = deck.cards as Record<string, unknown>[];
    delete cards[0]?.kind;
    const parsed = LearningObjectSchema.parse(deck);
    expect(parsed).toMatchObject({ tags: [], sourceRefs: [] });
    if (parsed.type !== "deck") throw new Error("type");
    expect(parsed.cards[0]?.kind).toBe("basic");
  });

  it("trims text", () => {
    const sheet = fixture("sheet");
    sheet.title = "  Newton  ";
    expect(LearningObjectSchema.parse(sheet).title).toBe("Newton");
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any -- fixtures are mutated loosely on purpose */
type Mutation = [
  name: string,
  type: ObjectType,
  mutate: (o: Record<string, any>) => void,
  expected: string,
];

const INVALID: Mutation[] = [
  ["unknown type", "deck", (o) => (o.type = "html"), "type: must be one of"],
  ["missing title", "deck", (o) => delete o.title, "title:"],
  ["empty title", "sheet", (o) => (o.title = "   "), "title: empty"],
  ["bad id", "deck", (o) => (o.id = "../etc"), "id: must be"],
  ["bad timestamp", "deck", (o) => (o.createdAt = "yesterday"), "createdAt:"],
  ["unknown key", "deck", (o) => (o.html = "<b>x</b>"), "html"],
  ["empty card front", "deck", (o) => (o.cards[3].front = ""), "cards[3].front: empty"],
  ["basic card without back", "deck", (o) => (o.cards[0].back = ""), "cards[0].back: empty"],
  ["cloze without deletion", "deck", (o) => (o.cards[2].front = "No gap"), "cards[2].front: cloze"],
  ["duplicate card id", "deck", (o) => (o.cards[1].id = "c1"), 'cards[1].id: duplicate id "c1"'],
  ["bad card kind", "deck", (o) => (o.cards[0].kind = "essay"), "cards[0].kind:"],
  ["bad lang tag", "vocab", (o) => (o.langTo = "English!"), "langTo: must be a language tag"],
  ["bad gender", "vocab", (o) => (o.entries[0].gender = "der"), "entries[0].gender:"],
  [
    "empty translation",
    "vocab",
    (o) => (o.entries[1].translation = ""),
    "entries[1].translation: empty",
  ],
  [
    "mindmap duplicate node",
    "mindmap",
    (o) => (o.root.children[1].id = "n1"),
    "root.children[1].id: duplicate",
  ],
  [
    "mindmap missing label",
    "mindmap",
    (o) => delete o.root.children[0].label,
    "root.children[0].label",
  ],
  [
    "single answer out of range",
    "quiz",
    (o) => (o.questions[0].answer = 7),
    "questions[0].answer: index 7",
  ],
  ["single without options", "quiz", (o) => delete o.questions[0].options, "questions[0].options"],
  [
    "multi answer not array",
    "quiz",
    (o) => (o.questions[1].answer = 1),
    "questions[1].answer: multi",
  ],
  [
    "truefalse with options",
    "quiz",
    (o) => (o.questions[2].options = ["a", "b"]),
    "questions[2].options",
  ],
  [
    "short with number answer",
    "quiz",
    (o) => (o.questions[3].answer = 3),
    "questions[3].answer: short",
  ],
  [
    "missing explanation",
    "quiz",
    (o) => delete o.questions[0].explanation,
    "questions[0].explanation",
  ],
  [
    "arrow to unknown element",
    "animation",
    (o) => (o.steps[1].scene.elements[2].from = "nope"),
    'unknown element "nope"',
  ],
  [
    "highlight unknown",
    "animation",
    (o) => (o.steps[0].scene.highlight = ["ghost"]),
    "steps[0].scene.highlight[0]",
  ],
  [
    "coord out of grid",
    "animation",
    (o) => (o.steps[0].scene.elements[0].x = 500),
    "steps[0].scene.elements[0].x",
  ],
  ["bad animation kind", "animation", (o) => (o.kind = "movie"), "kind:"],
];
/* eslint-enable @typescript-eslint/no-explicit-any */

describe("invalid fixtures", () => {
  it.each(INVALID)("%s", (_name, type, mutate, expected) => {
    const o = fixture(type);
    mutate(o);
    expect(errorOf(o)).toContain(expected);
  });

  it("rejects non-objects", () => {
    expect(errorOf(null)).toContain("type:");
    expect(errorOf("deck")).toContain("type:");
  });

  it("mindmap depth is capped", () => {
    const o = fixture("mindmap");
    let node = { id: "d0", label: "d0", children: [] as unknown[] };
    o.root = node;
    for (let i = 1; i <= 10; i++) {
      const child = { id: `d${i}`, label: `d${i}`, children: [] as unknown[] };
      node.children.push(child);
      node = child;
    }
    expect(errorOf(o)).toContain("deeper than");
  });

  it("errors are one line with a count of the rest", () => {
    const o = fixture("deck");
    o.title = "";
    o.id = "";
    const msg = errorOf(o);
    expect(msg).not.toContain("\n");
    expect(msg).toMatch(/\(\+\d+ more\)$/);
  });
});

describe("WorkspaceSchema", () => {
  it("accepts a workspace and defaults the color", () => {
    const ws = WorkspaceSchema.parse({
      id: "ws1",
      name: "Bio",
      createdAt: "2026-11-01T10:00:00.000Z",
    });
    expect(ws.color).toBe("zinc");
  });
  it("rejects unknown colors", () => {
    expect(
      WorkspaceSchema.safeParse({
        id: "ws1",
        name: "Bio",
        color: "#ff0000",
        createdAt: "2026-11-01T10:00:00Z",
      }).success,
    ).toBe(false);
  });
});
