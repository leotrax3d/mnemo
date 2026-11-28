import type { ExamQuestion } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { formatClock, gradeExamQuestion, moveItem } from "./exam";

const base = { id: "q", objectId: "o", itemId: "i", topic: "T", prompt: "?" };

describe("exam grading", () => {
  it("leaves free-text cards to the learner", () => {
    const q: ExamQuestion = { ...base, part: "cards", answer: "x" };
    expect(gradeExamQuestion(q, { kind: "text", value: "x" }).selfCheck).toBe(true);
  });

  it("grades vocab with typo tolerance", () => {
    const q: ExamQuestion = { ...base, part: "vocab", answer: "la maison", lang: "fr" };
    expect(gradeExamQuestion(q, { kind: "text", value: "maisom" }).correct).toBe(true);
    expect(gradeExamQuestion(q, { kind: "text", value: "chat" }).correct).toBe(false);
    expect(gradeExamQuestion(q, undefined).score).toBe(0);
  });

  it("grades quiz kinds, with partial credit for multi", () => {
    const single: ExamQuestion = {
      ...base,
      part: "quiz",
      kind: "single",
      options: ["a", "b"],
      answer: 1,
    };
    expect(gradeExamQuestion(single, { kind: "choice", value: 1 }).correct).toBe(true);
    const tf: ExamQuestion = { ...base, part: "quiz", kind: "truefalse", answer: false };
    expect(gradeExamQuestion(tf, { kind: "bool", value: true }).correct).toBe(false);
    const multi: ExamQuestion = {
      ...base,
      part: "quiz",
      kind: "multi",
      options: ["a", "b", "c", "d"],
      answer: [0, 2],
    };
    expect(gradeExamQuestion(multi, { kind: "choices", value: [0, 2] })).toMatchObject({
      correct: true,
      score: 1,
    });
    const partial = gradeExamQuestion(multi, { kind: "choices", value: [0] });
    expect(partial.correct).toBe(false);
    expect(partial.score).toBeCloseTo(0.375);
  });

  it("scores timelines by position", () => {
    const q: ExamQuestion = {
      ...base,
      part: "timeline",
      items: ["B", "A", "C"],
      answer: [1, 0, 2],
    };
    expect(gradeExamQuestion(q, { kind: "order", value: [1, 0, 2] }).correct).toBe(true);
    expect(gradeExamQuestion(q, { kind: "order", value: [0, 1, 2] }).score).toBeCloseTo(1 / 3);
  });

  it("formats the clock and moves items", () => {
    expect(formatClock(65)).toBe("1:05");
    expect(formatClock(3725)).toBe("1:02:05");
    expect(formatClock(-3)).toBe("0:00");
    expect(moveItem([0, 1, 2], 0, 1)).toEqual([1, 0, 2]);
    expect(moveItem([0, 1, 2], 0, -1)).toEqual([0, 1, 2]);
  });
});
