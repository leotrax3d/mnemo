import { describe, expect, it } from "vitest";
import {
  answerCandidates,
  answersMatch,
  findConfusion,
  normalizeAnswer,
  pairKeys,
} from "./confusion.js";
import type { LearningObject } from "./schemas.js";

const meta = {
  tags: [],
  sourceRefs: [],
  createdAt: "2026-11-28T09:00:00Z",
  updatedAt: "2026-11-28T09:00:00Z",
};
const deck = {
  ...meta,
  id: "d1",
  type: "deck",
  title: "Cell division",
  cards: [
    { id: "c1", kind: "basic", front: "Division making two identical cells?", back: "Mitosis" },
    { id: "c2", kind: "basic", front: "Division making four gametes?", back: "Meiosis" },
    {
      id: "c3",
      kind: "basic",
      front: "Explain the cell cycle",
      back: "A long answer about growth, synthesis, checkpoints, and division phases",
    },
  ],
} as LearningObject;
const vocab = {
  ...meta,
  id: "v1",
  type: "vocab",
  title: "Spanish",
  langFrom: "en",
  langTo: "es",
  entries: [
    { id: "e1", term: "house", translation: "la casa" },
    { id: "e2", term: "thing", translation: "la cosa" },
  ],
} as LearningObject;
const candidates = answerCandidates([deck, vocab]);

describe("answer matching", () => {
  it("normalizes case, accents, markdown and articles", () => {
    expect(normalizeAnswer("  **Mitöse** ")).toBe("mitose");
    expect(normalizeAnswer("La Casa!")).toBe("casa");
    expect(answersMatch("meiosis", "Meiosis")).toBe(true);
    expect(answersMatch("meiossis", "Meiosis")).toBe(true);
    // Long answers aren't compared: too easy to match by accident.
    expect(
      answersMatch(
        "growth",
        "A long answer about growth, synthesis, checkpoints, and division phases",
      ),
    ).toBe(false);
  });

  it("finds the item whose answer was given instead", () => {
    const hit = findConfusion(
      "meiosis",
      { objectId: "d1", itemId: "c1", direction: "fwd" },
      candidates,
    );
    expect(hit).toMatchObject({
      objectId: "d1",
      itemId: "c2",
      label: "Division making four gametes?",
    });
    // The correct answer, or an unrelated wrong one, is no confusion.
    expect(
      findConfusion("mitosis", { objectId: "d1", itemId: "c1", direction: "fwd" }, candidates),
    ).toBeNull();
    expect(
      findConfusion("osmosis", { objectId: "d1", itemId: "c1", direction: "fwd" }, candidates),
    ).toBeNull();
  });

  it("works for vocab in the same direction and orders pair keys", () => {
    const hit = findConfusion(
      "la cosa",
      { objectId: "v1", itemId: "e1", direction: "fwd" },
      candidates,
    );
    expect(hit?.itemId).toBe("e2");
    expect(pairKeys({ objectId: "v1", itemId: "e2" }, { objectId: "v1", itemId: "e1" })).toEqual([
      "v1:e1",
      "v1:e2",
    ]);
  });
});
