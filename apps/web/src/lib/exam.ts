import type { ExamQuestion } from "@mnemo/core";
import { matchAnswer } from "./match";

/** What the learner entered for one question. */
export type ExamResponse =
  | { kind: "text"; value: string }
  | { kind: "choice"; value: number }
  | { kind: "choices"; value: number[] }
  | { kind: "bool"; value: boolean }
  | { kind: "order"; value: number[] };

export interface Graded {
  correct: boolean;
  /** 0..1 partial credit. */
  score: number;
  /** Needs the learner to compare with the answer (free-text cards). */
  selfCheck: boolean;
}

/** Cards and math answers are compared by the learner; everything else grades itself. */
export function needsSelfCheck(q: ExamQuestion): boolean {
  return q.part === "cards" || q.part === "math";
}

/** Initial order for a timeline question: the shuffled items as shown. */
export function initialOrder(q: ExamQuestion): number[] {
  return q.part === "timeline" ? q.items.map((_, i) => i) : [];
}

export function gradeExamQuestion(q: ExamQuestion, r: ExamResponse | undefined): Graded {
  const no: Graded = { correct: false, score: 0, selfCheck: false };
  if (needsSelfCheck(q)) return { correct: false, score: 0, selfCheck: true };
  if (q.part === "vocab") {
    if (r?.kind !== "text" || !r.value.trim()) return no;
    const ok = matchAnswer(r.value, q.answer, q.lang).correct;
    return { correct: ok, score: ok ? 1 : 0, selfCheck: false };
  }
  if (q.part === "timeline") {
    const order = r?.kind === "order" ? r.value : initialOrder(q);
    const hits = q.answer.filter((want, k) => order[k] === want).length;
    const score = q.answer.length ? hits / q.answer.length : 0;
    return { correct: score === 1, score, selfCheck: false };
  }
  if (q.part !== "quiz") return no;
  if (q.kind === "single") {
    const ok = r?.kind === "choice" && r.value === q.answer;
    return { correct: ok, score: ok ? 1 : 0, selfCheck: false };
  }
  if (q.kind === "truefalse") {
    const ok = r?.kind === "bool" && r.value === q.answer;
    return { correct: ok, score: ok ? 1 : 0, selfCheck: false };
  }
  if (q.kind === "multi") {
    if (r?.kind !== "choices" || !Array.isArray(q.answer)) return no;
    const want = new Set(q.answer);
    const got = new Set(r.value);
    const n = q.options?.length ?? 0;
    // Each option counts: chosen when it should be, left out when it shouldn't.
    let right = 0;
    for (let i = 0; i < n; i++) if (want.has(i) === got.has(i)) right++;
    const score = n ? right / n : 0;
    return { correct: score === 1, score: score === 1 ? 1 : score / 2, selfCheck: false };
  }
  // short
  if (r?.kind !== "text" || !r.value.trim() || typeof q.answer !== "string") return no;
  const ok = matchAnswer(r.value, q.answer).correct;
  return { correct: ok, score: ok ? 1 : 0, selfCheck: false };
}

/** mm:ss (or h:mm:ss) for the countdown. */
export function formatClock(totalSec: number): string {
  const s = Math.max(0, Math.floor(totalSec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const sec = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${sec}` : `${m}:${sec}`;
}

/** Moves item `from` one step up (-1) or down (+1) in an order. */
export function moveItem(order: readonly number[], from: number, dir: -1 | 1): number[] {
  const to = from + dir;
  if (to < 0 || to >= order.length) return [...order];
  const next = [...order];
  [next[from], next[to]] = [next[to] as number, next[from] as number];
  return next;
}
