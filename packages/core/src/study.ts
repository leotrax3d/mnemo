import { z } from "zod";
import { IdSchema } from "./schemas.js";

/**
 * Study plans and exam simulation. The scheduling math is pure and lives here so the server,
 * the web app and tests share it.
 */

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "use YYYY-MM-DD");

/* ------------------------------------------------------------------ plan */

/** `workspaces/<slug>/plan.json`: exam date and the objects it covers (empty: all). */
export const StudyPlanSchema = z.strictObject({
  examDate: Day,
  objectIds: z.array(IdSchema).max(200).default([]),
  createdAt: z.iso.datetime({ offset: true }),
  updatedAt: z.iso.datetime({ offset: true }),
});
export type StudyPlan = z.infer<typeof StudyPlanSchema>;

export const PutPlanBody = z.strictObject({
  examDate: Day,
  objectIds: z.array(IdSchema).max(200).default([]),
});
export type PutPlanBody = z.infer<typeof PutPlanBody>;

/** Default retention far from the exam and the target in the last days before it. */
export const BASE_RETENTION = 0.9;
export const EXAM_RETENTION = 0.95;
/** Retention starts rising this many days before the exam. */
export const RAMP_DAYS = 21;
/** All new cards should be introduced this share of the time before the exam (min 1 day). */
const REVIEW_BUFFER = 0.2;
/** Above these a plan is flagged as unrealistic. */
export const MAX_NEW_PER_DAY = 60;
export const MAX_MINUTES_PER_DAY = 120;
export const DEFAULT_SECONDS_PER_REVIEW = 12;

/** Whole days from `from` to `to` (YYYY-MM-DD, local calendar days). */
export function daysBetween(from: string, to: string): number {
  const [fy = 0, fm = 1, fd = 1] = from.split("-").map(Number);
  const [ty = 0, tm = 1, td = 1] = to.split("-").map(Number);
  return Math.round((Date.UTC(ty, tm - 1, td) - Date.UTC(fy, fm - 1, fd)) / 86_400_000);
}

/**
 * Desired retention for a given number of days left: BASE_RETENTION until RAMP_DAYS before the
 * exam, then linearly up to EXAM_RETENTION, which holds for the last 3 days. Higher retention
 * means shorter intervals, so material is fresh on exam day.
 */
export function planRetention(daysLeft: number): number {
  if (daysLeft >= RAMP_DAYS) return BASE_RETENTION;
  if (daysLeft <= 3) return EXAM_RETENTION;
  const t = (RAMP_DAYS - daysLeft) / (RAMP_DAYS - 3);
  return Math.round((BASE_RETENTION + t * (EXAM_RETENTION - BASE_RETENTION)) * 1000) / 1000;
}

/** Days available for introducing new cards: leave a review-only buffer before the exam. */
export function introDays(daysLeft: number): number {
  if (daysLeft <= 1) return 1;
  return Math.max(1, daysLeft - Math.max(1, Math.floor(daysLeft * REVIEW_BUFFER)));
}

/** New cards per day so that all of them are introduced before the review buffer. */
export function planNewPerDay(newRemaining: number, daysLeft: number): number {
  if (newRemaining <= 0) return 0;
  return Math.ceil(newRemaining / introDays(daysLeft));
}

export interface PlanInput {
  today: string;
  examDate: string;
  /** Units of the plan's objects never reviewed. */
  newRemaining: number;
  /** Units of the plan's objects due today (incl. overdue). */
  dueToday: number;
  /** New units already introduced today (count toward today's target). */
  introducedToday: number;
  /** Measured average, or DEFAULT_SECONDS_PER_REVIEW. */
  secondsPerReview: number;
}

export type PlanWarning = "past" | "today" | "too-many-new" | "too-long" | "empty";

export interface PlanAssessment {
  daysLeft: number;
  desiredRetention: number;
  newPerDay: number;
  /** New cards still to introduce today. */
  newToday: number;
  /** Reviews + new cards for today. */
  dailyTarget: number;
  estMinutes: number;
  realistic: boolean;
  warnings: PlanWarning[];
}

/** Daily target, retention and warnings for one plan on one day. */
export function assessPlan(i: PlanInput): PlanAssessment {
  const daysLeft = daysBetween(i.today, i.examDate);
  const warnings: PlanWarning[] = [];
  if (daysLeft < 0) warnings.push("past");
  else if (daysLeft === 0) warnings.push("today");
  // New units left at the start of today: today's quota includes what was already introduced.
  const newAtStart = i.newRemaining + i.introducedToday;
  const newPerDay = daysLeft < 0 ? 0 : planNewPerDay(newAtStart, Math.max(1, daysLeft));
  const newToday = Math.max(0, Math.min(i.newRemaining, newPerDay - i.introducedToday));
  // New cards come back the same day (learning steps): count them about twice.
  const dailyTarget = i.dueToday + newToday;
  const estMinutes = Math.ceil(((i.dueToday + newToday * 2) * i.secondsPerReview) / 60);
  if (newPerDay > MAX_NEW_PER_DAY) warnings.push("too-many-new");
  if (estMinutes > MAX_MINUTES_PER_DAY) warnings.push("too-long");
  if (newAtStart === 0 && i.dueToday === 0 && daysLeft > 0) warnings.push("empty");
  return {
    daysLeft,
    desiredRetention: planRetention(Math.max(0, daysLeft)),
    newPerDay,
    newToday,
    dailyTarget,
    estMinutes,
    realistic: !warnings.some((w) => w === "past" || w === "too-many-new" || w === "too-long"),
    warnings,
  };
}

export interface PlanSummary extends PlanAssessment {
  workspaceId: string;
  workspaceName: string;
  plan: StudyPlan;
  newRemaining: number;
  dueToday: number;
}

/* ------------------------------------------------------------------ exam */

export const EXAM_PARTS = ["cards", "quiz", "vocab", "timeline", "math"] as const;
export type ExamPart = (typeof EXAM_PARTS)[number];

export const GRADE_SCALES = ["de", "us", "percent"] as const;
export type GradeScale = (typeof GRADE_SCALES)[number];

export const CreateExamBody = z.strictObject({
  durationMin: z.number().int().min(1).max(240),
  /** Questions per part; parts without material are left out. */
  mix: z.partialRecord(z.enum(EXAM_PARTS), z.number().int().min(0).max(100)),
  objectIds: z.array(IdSchema).max(200).optional(),
});
export type CreateExamBody = z.infer<typeof CreateExamBody>;

/** One exam question. Answers ship with it: this is self-study, grading runs in the browser. */
export type ExamQuestion =
  | {
      id: string;
      part: "cards" | "math";
      objectId: string;
      itemId: string;
      topic: string;
      prompt: string;
      answer: string;
    }
  | {
      id: string;
      part: "vocab";
      objectId: string;
      itemId: string;
      topic: string;
      prompt: string;
      answer: string;
      lang: string;
    }
  | {
      id: string;
      part: "quiz";
      objectId: string;
      itemId: string;
      topic: string;
      kind: "single" | "multi" | "truefalse" | "short";
      prompt: string;
      options?: string[];
      answer: number | number[] | boolean | string;
    }
  | {
      id: string;
      part: "timeline";
      objectId: string;
      itemId: string;
      topic: string;
      prompt: string;
      /** Step titles in a shuffled order; `answer` is the correct order of indexes into it. */
      items: string[];
      answer: number[];
    };

export interface ExamDto {
  id: string;
  workspaceId: string;
  durationMin: number;
  createdAt: string;
  questions: ExamQuestion[];
  /** Parts asked for but without material. */
  missing: ExamPart[];
}

export const ExamAnswerSchema = z.strictObject({
  questionId: z.string().min(1).max(40),
  correct: z.boolean(),
  /** Partial credit (multi-select, ordering): 0..1. */
  score: z.number().min(0).max(1),
});

export const SubmitExamBody = z.strictObject({
  examId: IdSchema,
  durationMin: z.number().int().min(1).max(240),
  /** Seconds actually used. */
  usedSec: z
    .number()
    .int()
    .min(0)
    .max(240 * 60),
  scale: z.enum(GRADE_SCALES).default("de"),
  answers: z.array(ExamAnswerSchema).max(500),
  /** Per-question topic and the objectId/itemId it came from, for weak topics. */
  questions: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(40),
        part: z.enum(EXAM_PARTS),
        topic: z.string().max(200),
        objectId: IdSchema,
        itemId: z.string().max(40),
      }),
    )
    .max(500),
});
export type SubmitExamBody = z.infer<typeof SubmitExamBody>;

export interface WeakTopic {
  topic: string;
  objectId: string;
  missed: number;
  total: number;
  /** Missed card/vocab items, for "practice these". */
  itemIds: string[];
}

export interface ExamResultDto {
  id: string;
  workspaceId: string;
  workspaceName?: string;
  takenAt: string;
  durationMin: number;
  usedSec: number;
  score: number;
  maxScore: number;
  percent: number;
  scale: GradeScale;
  grade: string;
  weakTopics: WeakTopic[];
}

/**
 * Grade estimate from a percentage. "de": German school grades 1–6 with the common IHK/KMK
 * thresholds (92/81/67/50/30 %), "us": A–F (90/80/70/60), "percent": the rounded percentage.
 */
export function gradeFor(percent: number, scale: GradeScale): string {
  const p = Math.max(0, Math.min(100, percent));
  if (scale === "percent") return `${Math.round(p)}%`;
  if (scale === "us") return p >= 90 ? "A" : p >= 80 ? "B" : p >= 70 ? "C" : p >= 60 ? "D" : "F";
  return p >= 92 ? "1" : p >= 81 ? "2" : p >= 67 ? "3" : p >= 50 ? "4" : p >= 30 ? "5" : "6";
}

/** Topics with misses, worst first (by miss rate, then count). */
export function weakTopics(
  questions: SubmitExamBody["questions"],
  answers: SubmitExamBody["answers"],
): WeakTopic[] {
  const byId = new Map(answers.map((a) => [a.questionId, a]));
  const topics = new Map<string, WeakTopic>();
  for (const q of questions) {
    const key = `${q.objectId}\u0000${q.topic}`;
    const t = topics.get(key) ?? {
      topic: q.topic,
      objectId: q.objectId,
      missed: 0,
      total: 0,
      itemIds: [],
    };
    t.total++;
    if (!byId.get(q.id)?.correct) {
      t.missed++;
      if (q.part === "cards" || q.part === "math" || q.part === "vocab") t.itemIds.push(q.itemId);
    }
    topics.set(key, t);
  }
  return [...topics.values()]
    .filter((t) => t.missed > 0)
    .sort((a, b) => b.missed / b.total - a.missed / a.total || b.missed - a.missed)
    .slice(0, 8);
}
