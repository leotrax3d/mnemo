import { describe, expect, it } from "vitest";
import { alternatives, levenshtein, matchAnswer, stripAccents } from "./match";

describe("matchAnswer", () => {
  it("ignores case, spaces and punctuation", () => {
    expect(matchAnswer("  Chlorophyll. ", "chlorophyll")).toMatchObject({
      correct: true,
      kind: "exact",
    });
  });

  it("accepts missing accents but reports them", () => {
    expect(matchAnswer("cafe", "café", "fr")).toMatchObject({ correct: true, kind: "accents" });
    expect(matchAnswer("Muller", "Müller", "de").kind).toBe("accents");
  });

  it("drops leading articles in either answer", () => {
    expect(matchAnswer("Haus", "das Haus", "de").kind).toBe("exact");
    expect(matchAnswer("la maison", "maison", "fr").kind).toBe("exact");
    expect(matchAnswer("l’eau", "eau", "fr").kind).toBe("exact");
    expect(matchAnswer("run", "to run", "en").kind).toBe("exact");
  });

  it("allows one typo in longer answers only", () => {
    expect(matchAnswer("chlorophyl", "chlorophyll").kind).toBe("typo");
    expect(matchAnswer("cat", "car").correct).toBe(false);
  });

  it("accepts any listed alternative", () => {
    expect(matchAnswer("automobile", "car / automobile")).toMatchObject({
      correct: true,
      expected: "automobile",
    });
    expect(matchAnswer("large", "big; large").correct).toBe(true);
  });

  it("ignores parenthesized notes", () => {
    expect(matchAnswer("bank", "bank (river)").kind).toBe("exact");
  });

  it("rejects empty and wrong answers", () => {
    expect(matchAnswer("", "Haus").correct).toBe(false);
    expect(matchAnswer("Hund", "das Haus", "de").kind).toBe("wrong");
  });
});

describe("helpers", () => {
  it("strips accents", () => {
    expect(stripAccents("Ça déjà")).toBe("Ca deja");
  });
  it("splits alternatives", () => {
    expect(alternatives("a / b; c")).toEqual(["a", "b", "c"]);
  });
  it("computes edit distance", () => {
    expect(levenshtein("kitten", "sitting")).toBe(3);
    expect(levenshtein("", "ab")).toBe(2);
  });
});
