import type { QuizQuestion } from "@mnemo/core";
import { matchAnswer } from "./match";

/** What the learner picked: option index, option indexes, true/false or typed text. */
export type QuizResponse = number | number[] | boolean | string;

export function isAnswered(q: QuizQuestion, r: QuizResponse | undefined): boolean {
  if (r === undefined) return false;
  if (q.kind === "multi") return Array.isArray(r) && r.length > 0;
  if (q.kind === "short") return typeof r === "string" && r.trim().length > 0;
  return true;
}

export function isCorrect(q: QuizQuestion, r: QuizResponse | undefined): boolean {
  if (r === undefined) return false;
  switch (q.kind) {
    case "single":
    case "truefalse":
      return r === q.answer;
    case "multi": {
      if (!Array.isArray(r) || !Array.isArray(q.answer)) return false;
      const want = new Set(q.answer);
      return r.length === want.size && r.every((i) => want.has(i));
    }
    case "short":
      return typeof r === "string" && typeof q.answer === "string"
        ? matchAnswer(r, q.answer).correct
        : false;
  }
}

/** The right answer as display text. */
export function answerText(q: QuizQuestion, yes = "True", no = "False"): string {
  const opt = (i: number) => q.options?.[i] ?? `#${i + 1}`;
  if (typeof q.answer === "boolean") return q.answer ? yes : no;
  if (typeof q.answer === "number") return opt(q.answer);
  if (Array.isArray(q.answer)) return q.answer.map(opt).join(", ");
  return q.answer;
}

export interface QuizScore {
  correct: number;
  total: number;
  percent: number;
  wrong: string[];
}

export function scoreQuiz(
  questions: readonly QuizQuestion[],
  responses: Readonly<Record<string, QuizResponse>>,
): QuizScore {
  const wrong = questions.filter((q) => !isCorrect(q, responses[q.id])).map((q) => q.id);
  const total = questions.length;
  const correct = total - wrong.length;
  return { correct, total, percent: total ? Math.round((correct / total) * 100) : 0, wrong };
}
