import { describe, expect, it } from "vitest";
import { cardSides, clozeBack, clozeFront, clozeGaps } from "./cloze";

const TEXT = "The {{c1::citric acid cycle}} runs in the {{c2::matrix::place}}.";

describe("cloze", () => {
  it("finds gaps with optional hints", () => {
    expect(clozeGaps(TEXT)).toEqual([
      { n: 1, answer: "citric acid cycle" },
      { n: 2, answer: "matrix", hint: "place" },
    ]);
  });

  it("hides gaps on the front and bolds them on the back", () => {
    expect(clozeFront(TEXT)).toBe("The […] runs in the [place].");
    expect(clozeBack(TEXT)).toBe("The **citric acid cycle** runs in the **matrix**.");
  });

  it("builds card sides per kind and direction", () => {
    const basic = { kind: "basic" as const, front: "Q", back: "A" };
    expect(cardSides(basic)).toEqual({ prompt: "Q", answer: "A" });
    expect(cardSides({ ...basic, kind: "reverse" }, "rev")).toEqual({ prompt: "A", answer: "Q" });
    expect(cardSides({ kind: "cloze", front: "{{c1::x}} y", back: "extra" })).toEqual({
      prompt: "[…] y",
      answer: "**x** y\n\nextra",
    });
  });
});
