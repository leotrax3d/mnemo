import type { QuizQuestion } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { answerText, isAnswered, isCorrect, scoreQuiz } from "./quiz";

const base = { prompt: "?", explanation: "because" };
const single: QuizQuestion = { ...base, id: "s", kind: "single", options: ["a", "b"], answer: 1 };
const multi: QuizQuestion = {
  ...base,
  id: "m",
  kind: "multi",
  options: ["a", "b", "c"],
  answer: [0, 2],
};
const tf: QuizQuestion = { ...base, id: "t", kind: "truefalse", answer: false };
const short: QuizQuestion = { ...base, id: "x", kind: "short", answer: "Mitochondrion" };

describe("quiz", () => {
  it("checks each kind", () => {
    expect(isCorrect(single, 1)).toBe(true);
    expect(isCorrect(single, 0)).toBe(false);
    expect(isCorrect(multi, [2, 0])).toBe(true);
    expect(isCorrect(multi, [0])).toBe(false);
    expect(isCorrect(tf, false)).toBe(true);
    expect(isCorrect(short, "the mitochondrion")).toBe(true);
    expect(isCorrect(short, undefined)).toBe(false);
  });

  it("knows when a question is answered", () => {
    expect(isAnswered(multi, [])).toBe(false);
    expect(isAnswered(short, "  ")).toBe(false);
    expect(isAnswered(tf, false)).toBe(true);
  });

  it("formats the right answer", () => {
    expect(answerText(multi)).toBe("a, c");
    expect(answerText(tf)).toBe("False");
    expect(answerText(short)).toBe("Mitochondrion");
  });

  it("scores a run", () => {
    expect(scoreQuiz([single, multi, tf, short], { s: 1, m: [0], t: false })).toEqual({
      correct: 2,
      total: 4,
      percent: 50,
      wrong: ["m", "x"],
    });
    expect(scoreQuiz([], {}).percent).toBe(0);
  });
});
