import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures/index.js";
import {
  isNearDuplicate,
  isYesNoQuestion,
  leaksAnswer,
  lintObject,
  normalizeText,
  similarity,
  type LintRule,
} from "./lint.js";
import { LearningObjectSchema, type LearningObject } from "./schemas.js";

const T = "2026-11-26T09:00:00.000Z";
const base = { id: "o1", title: "T", tags: [], sourceRefs: [], createdAt: T, updatedAt: T };
const obj = (o: Record<string, unknown>): LearningObject =>
  LearningObjectSchema.parse({ ...base, ...o });
const rules = (o: LearningObject, opts = {}): LintRule[] =>
  lintObject(o, { limit: 50, ...opts }).findings.map((f) => f.rule);

describe("text helpers", () => {
  it("normalizes markdown, cloze and accents", () => {
    expect(normalizeText("The {{c1::Nucléus}} **stores** `DNA`!")).toBe("the nucleus stores dna");
  });

  it("scores similarity and near duplicates", () => {
    expect(similarity("Which organelle makes ATP?", "which organelle makes ATP")).toBe(1);
    expect(similarity("photosynthesis", "respiration")).toBeLessThan(0.5);
    expect(isNearDuplicate("Which organelle makes ATP?", "Which organelle make ATP?")).toBe(true);
    expect(isNearDuplicate("Which number follows 1?", "Which number follows 2?")).toBe(false);
  });

  it("detects leaked answers as whole words only", () => {
    expect(leaksAnswer("What does the mitochondrion make?", "mitochondrion")).toBe(true);
    expect(leaksAnswer("Name the cell's power plant", "plan")).toBe(false);
    expect(leaksAnswer("Value of pi?", "pi")).toBe(false); // too short to judge
  });

  it("detects yes/no questions", () => {
    expect(isYesNoQuestion("Is the nucleus an organelle?")).toBe(true);
    expect(isYesNoQuestion("Ist Berlin die Hauptstadt?")).toBe(true);
    expect(isYesNoQuestion("Is light a wave or a particle?")).toBe(false);
    expect(isYesNoQuestion("Which organelle stores DNA?")).toBe(false);
  });
});

describe("lintObject", () => {
  it("passes every valid fixture with a high score", () => {
    for (const type of ["deck", "vocab", "mindmap", "sheet", "quiz", "animation"] as const) {
      const report = lintObject(LearningObjectSchema.parse(fixture(type)));
      expect(
        report.findings.filter((f) => f.severity === "error"),
        type,
      ).toEqual([]);
      expect(report.score, type).toBeGreaterThanOrEqual(80);
    }
  });

  it("flags deck problems", () => {
    const deck = obj({
      type: "deck",
      cards: [
        { id: "a", front: "Is the nucleus an organelle?", back: "Yes" },
        { id: "b", front: "What does the ribosome do in the ribosome?", back: "ribosome" },
        { id: "c", front: "Which organelle builds proteins?", back: "Ribosome" },
        { id: "d", front: "Which organelle builds proteins", back: "The ribosome" },
        {
          id: "e",
          front: "Describe the Krebs cycle.",
          back: Array.from({ length: 30 }, (_, i) => `word${i}`).join(" "),
        },
        { id: "f", kind: "cloze", front: "The {{c1::nucleus}} stores DNA." },
      ],
    });
    const r = lintObject(deck, { limit: 50 });
    expect(r.findings.map((f) => `${f.path}:${f.rule}`)).toEqual([
      "cards[d]:duplicate",
      "cards[b]:answer-leak",
      "cards[a]:yes-no",
      "cards[e]:too-long",
    ]);
    expect(r.score).toBe(100 - 15 - 15 - 6 - 6);
  });

  it("caps returned findings at 5 but counts all", () => {
    const cards = Array.from({ length: 8 }, (_, i) => ({
      id: `c${i}`,
      front: `Is ${i} even?`,
      back: "No",
    }));
    const r = lintObject(obj({ type: "deck", cards }));
    expect(r.total).toBe(8);
    expect(r.findings).toHaveLength(5);
  });

  it("asks for sourceRefs only when the workspace has sources", () => {
    const deck = obj({ type: "deck", cards: [{ id: "a", front: "Q?", back: "A" }] });
    expect(rules(deck)).toEqual([]);
    expect(rules(deck, { expectSourceRefs: true })).toEqual(["missing-source"]);
  });

  it("flags vocab without examples and duplicate terms", () => {
    const vocab = obj({
      type: "vocab",
      langFrom: "es",
      langTo: "en",
      entries: [
        { id: "a", term: "el perro", translation: "dog", example: "El perro ladra." },
        { id: "b", term: "el perro", translation: "the dog" },
        { id: "c", term: "la vaca", translation: "cow" },
      ],
    });
    const r = lintObject(vocab, { limit: 50 });
    expect(r.findings.map((f) => f.rule)).toEqual(["duplicate", "vocab-example"]);
    expect(r.findings[1]?.message).toBe("2 entries have no example sentence");
  });

  it("flags mind maps that are empty, deep, wide or wordy", () => {
    expect(rules(obj({ type: "mindmap", root: { id: "r", label: "Topic" } }))).toEqual([
      "mindmap-empty",
    ]);
    const deep = obj({
      type: "mindmap",
      root: {
        id: "r",
        label: "R",
        children: [
          {
            id: "a",
            label: "A",
            children: [
              {
                id: "b",
                label: "B",
                children: [{ id: "c", label: "C", children: [{ id: "d", label: "D" }] }],
              },
            ],
          },
        ],
      },
    });
    expect(rules(deep)).toEqual(["mindmap-depth"]);
    const wide = obj({
      type: "mindmap",
      root: {
        id: "r",
        label: "R",
        children: Array.from({ length: 8 }, (_, i) => ({
          id: `n${i}`,
          label: `Topic ${String.fromCharCode(65 + i)}`,
        })),
      },
    });
    expect(rules(wide)).toEqual(["mindmap-width"]);
    const wordy = obj({
      type: "mindmap",
      root: {
        id: "r",
        label: "R",
        children: [
          { id: "a", label: "This label is a whole sentence about things", children: [] },
          { id: "b", label: "Examples", children: [{ id: "b1", label: "Examples" }] },
        ],
      },
    });
    // "Examples" under different parents is fine.
    expect(rules(wordy)).toEqual(["mindmap-label"]);
  });

  it("warns once when a mind map explicitly uses more than five distinct hues", () => {
    const map = {
      type: "mindmap",
      root: {
        id: "r",
        label: "Topic",
        color: "red",
        children: [
          { id: "a", label: "First", color: "orange" },
          { id: "b", label: "Second", color: "amber" },
          { id: "c", label: "Third", color: "lime" },
          { id: "d", label: "Fourth", color: "red" },
          { id: "e", label: "Fifth" },
          { id: "f", label: "Sixth", children: [{ id: "g", label: "Detail", color: "green" }] },
        ],
      },
    };
    expect(rules(obj(map))).toEqual([]);
    expect(lintObject(obj({ ...map, color: "blue" }))).toEqual({
      score: 94,
      total: 1,
      findings: [
        {
          path: "root",
          rule: "mindmap-hues",
          severity: "warn",
          message: "6 explicit hues (max 5); reuse hues for related nodes",
        },
      ],
    });
  });

  it("flags quiz leaks and duplicate options", () => {
    const quiz = obj({
      type: "quiz",
      questions: [
        {
          id: "a",
          kind: "short",
          prompt: "Which molecule, tRNA or mRNA, carries amino acids?",
          answer: "tRNA",
          explanation: "x",
        },
        {
          id: "b",
          kind: "single",
          prompt: "Pick one",
          options: ["Cat", "cat", "Dog"],
          answer: 2,
          explanation: "x",
        },
        {
          id: "c",
          kind: "single",
          prompt: "Is the answer Nucleus?",
          options: ["Nucleus", "Ribosome"],
          answer: 0,
          explanation: "x",
        },
      ],
    });
    expect(rules(quiz)).toEqual(["answer-leak", "duplicate-option", "answer-leak"]);
  });

  it("flags empty sheet sections and duplicate animation steps", () => {
    const sheet = obj({ type: "sheet", sections: [{ id: "a", heading: "H", markdown: " " }] });
    expect(rules(sheet)).toEqual(["empty-section"]);
    const anim = obj({
      type: "animation",
      steps: [
        { id: "a", title: "Stimulus" },
        { id: "b", title: "stimulus" },
      ],
    });
    expect(rules(anim)).toEqual(["duplicate"]);
  });
});
