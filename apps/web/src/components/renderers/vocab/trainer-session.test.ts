import type { Vocab } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { buildTrainerItems, gradeForMatch, shuffle } from "./trainer-session";

const vocab: Vocab = {
  id: "v",
  type: "vocab",
  title: "French",
  tags: [],
  sourceRefs: [],
  createdAt: "2026-11-27T09:00:00Z",
  updatedAt: "2026-11-27T09:00:00Z",
  langFrom: "fr",
  langTo: "en",
  entries: [
    { id: "a", term: "la maison", translation: "house" },
    { id: "b", term: "le chat", translation: "cat" },
    { id: "c", term: "le chien", translation: "dog" },
    { id: "d", term: "l'arbre", translation: "tree" },
    { id: "e", term: "la voiture", translation: "car" },
  ],
};

describe("vocab trainer", () => {
  it("builds both directions with the right answer language", () => {
    const [fwd, rev] = buildTrainerItems(vocab, [
      { itemId: "a", direction: "fwd" },
      { itemId: "a", direction: "rev" },
    ]);
    expect(fwd).toMatchObject({ prompt: "la maison", expected: "house", answerLang: "en" });
    expect(rev).toMatchObject({ prompt: "house", expected: "la maison", answerLang: "fr" });
  });

  it("offers four distinct options including the answer", () => {
    const [item] = buildTrainerItems(vocab, [{ itemId: "b", direction: "fwd" }]);
    expect(item?.options).toHaveLength(4);
    expect(item?.options).toContain("cat");
    expect(new Set(item?.options).size).toBe(4);
  });

  it("skips units whose entry is gone", () => {
    expect(buildTrainerItems(vocab, [{ itemId: "zz", direction: "fwd" }])).toEqual([]);
  });

  it("maps match kinds to grades", () => {
    expect(gradeForMatch("exact")).toBe("good");
    expect(gradeForMatch("accents")).toBe("hard");
    expect(gradeForMatch("wrong")).toBe("again");
  });

  it("shuffles without losing items", () => {
    expect(shuffle([1, 2, 3, 4]).sort()).toEqual([1, 2, 3, 4]);
  });
});
