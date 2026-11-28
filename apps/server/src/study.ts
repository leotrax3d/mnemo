/**
 * Study plans (`workspaces/<slug>/plan.json`) and exam simulation (results in SQLite).
 *
 * A plan steers the review queue through ReviewService plan hooks: today's new-card quota
 * (spread so everything is introduced before a review-only buffer) and a desired retention that
 * rises towards the exam. Exams are built from the workspace's objects; grading runs in the
 * browser and only the outcome is stored.
 */
import {
  DEFAULT_SECONDS_PER_REVIEW,
  StudyPlanSchema,
  ValidationError,
  assessPlan,
  gradeFor,
  isReviewable,
  newId,
  weakTopics,
  type CreateExamBody,
  type ExamDto,
  type ExamPart,
  type ExamQuestion,
  type ExamResultDto,
  type LearningObject,
  type PlanSummary,
  type PutPlanBody,
  type StudyPlan,
  type SubmitExamBody,
} from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import type { EventBus } from "./events.js";
import { localDay, type ReviewService } from "./reviews.js";
import type { Db } from "./storage/db.js";
import { writeFileAtomic } from "./storage/fs-utils.js";
import type { Store } from "./storage/store.js";

export const PLAN_FILE = "plan.json";

interface ResultRow {
  id: string;
  workspace_id: string;
  taken_at: string;
  duration_min: number;
  used_sec: number;
  score: number;
  max_score: number;
  percent: number;
  scale: ExamResultDto["scale"];
  grade: string;
  weak_topics: string;
}

export class StudyService {
  readonly #db: Db;
  readonly #store: Store;
  readonly #reviews: ReviewService;
  readonly #bus: EventBus;
  readonly #now: () => Date;
  readonly #random: () => number;

  constructor(opts: {
    db: Db;
    store: Store;
    reviews: ReviewService;
    bus: EventBus;
    now: () => Date;
    random?: () => number;
  }) {
    this.#db = opts.db;
    this.#store = opts.store;
    this.#reviews = opts.reviews;
    this.#bus = opts.bus;
    this.#now = opts.now;
    this.#random = opts.random ?? Math.random;
    this.#reviews.setPlanHooks({
      retention: (ws) => {
        const s = this.#safeSummary(ws);
        return s && s.daysLeft >= 0 ? s.desiredRetention : null;
      },
      newBudget: (ws) => {
        const s = this.#safeSummary(ws);
        if (!s || s.daysLeft < 0) return null;
        return {
          objectIds: s.plan.objectIds.length ? new Set(s.plan.objectIds) : null,
          newToday: s.newToday,
        };
      },
    });
  }

  /* ---------------------------------------------------------- plans */

  #planFile(wsId: string): string {
    return path.join(this.#store.workspaceDir(wsId), PLAN_FILE);
  }

  getPlan(wsId: string): StudyPlan | null {
    let raw: string;
    try {
      raw = fs.readFileSync(this.#planFile(wsId), "utf8");
    } catch {
      return null;
    }
    try {
      const parsed = StudyPlanSchema.safeParse(JSON.parse(raw));
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }

  putPlan(wsId: string, body: PutPlanBody): PlanSummary {
    this.#store.getWorkspace(wsId);
    const known = new Set(
      this.#store
        .listObjects(wsId)
        .filter((o) => isReviewable(o.type))
        .map((o) => o.id),
    );
    const unknown = body.objectIds.find((id) => !known.has(id));
    if (unknown)
      throw new ValidationError(`objectIds: "${unknown}" is not a deck or vocab list here`);
    const prev = this.getPlan(wsId);
    const at = this.#now().toISOString();
    const plan: StudyPlan = {
      examDate: body.examDate,
      objectIds: [...new Set(body.objectIds)],
      createdAt: prev?.createdAt ?? at,
      updatedAt: at,
    };
    writeFileAtomic(this.#planFile(wsId), `${JSON.stringify(plan, null, 2)}\n`);
    this.#bus.emit({ kind: "workspace.updated", workspaceId: wsId, origin: "api" });
    return this.summary(wsId) as PlanSummary;
  }

  deletePlan(wsId: string): void {
    this.#store.getWorkspace(wsId);
    fs.rmSync(this.#planFile(wsId), { force: true });
    this.#bus.emit({ kind: "workspace.updated", workspaceId: wsId, origin: "api" });
  }

  /** Today's plan numbers for one workspace, or null without a plan. */
  summary(wsId: string): PlanSummary | null {
    const plan = this.getPlan(wsId);
    if (!plan) return null;
    const ws = this.#store.getWorkspace(wsId);
    const ids = plan.objectIds.length ? new Set(plan.objectIds) : null;
    const { newRemaining, dueToday } = this.#reviews.planCounts(wsId, ids);
    const a = assessPlan({
      today: localDay(this.#now()),
      examDate: plan.examDate,
      newRemaining,
      dueToday,
      introducedToday: this.#reviews.introducedToday(wsId),
      secondsPerReview: this.#reviews.secondsPerReview(wsId) ?? DEFAULT_SECONDS_PER_REVIEW,
    });
    return { ...a, workspaceId: wsId, workspaceName: ws.name, plan, newRemaining, dueToday };
  }

  #safeSummary(wsId: string): PlanSummary | null {
    try {
      return this.summary(wsId);
    } catch {
      return null;
    }
  }

  /** Every workspace with a plan, nearest exam first. */
  summaries(): PlanSummary[] {
    return this.#store
      .listWorkspaces()
      .map((w) => this.#safeSummary(w.id))
      .filter((s): s is PlanSummary => s !== null)
      .sort((a, b) => a.plan.examDate.localeCompare(b.plan.examDate));
  }

  /* ---------------------------------------------------------- exams */

  #shuffle<T>(items: T[]): T[] {
    const a = [...items];
    for (let i = a.length - 1; i > 0; i--) {
      const j = Math.floor(this.#random() * (i + 1));
      [a[i], a[j]] = [a[j] as T, a[i] as T];
    }
    return a;
  }

  /** Builds a timed exam from a mix of parts. Parts without material are reported as missing. */
  createExam(wsId: string, body: CreateExamBody): ExamDto {
    this.#store.getWorkspace(wsId);
    const ids = body.objectIds?.length ? new Set(body.objectIds) : null;
    const objects = this.#store.objects(wsId).filter((o) => !ids || ids.has(o.id));
    const pools = examPools(objects, (xs) => this.#shuffle(xs));
    const questions: ExamQuestion[] = [];
    const missing: ExamPart[] = [];
    for (const [part, n] of Object.entries(body.mix) as [ExamPart, number][]) {
      if (!n) continue;
      const pool = pools[part];
      if (pool.length === 0) missing.push(part);
      questions.push(...this.#shuffle(pool).slice(0, n));
    }
    if (questions.length === 0)
      throw new ValidationError(
        "mix: this workspace has no material for these parts; add cards, a quiz, vocab or a timeline",
      );
    return {
      id: newId(),
      workspaceId: wsId,
      durationMin: body.durationMin,
      createdAt: this.#now().toISOString(),
      questions: this.#shuffle(questions),
      missing,
    };
  }

  submitExam(wsId: string, body: SubmitExamBody): ExamResultDto {
    const ws = this.#store.getWorkspace(wsId);
    const known = new Set(body.questions.map((q) => q.id));
    const answers = body.answers.filter((a) => known.has(a.questionId));
    const maxScore = body.questions.length;
    if (maxScore === 0) throw new ValidationError("questions: the exam had no questions");
    const score = answers.reduce((n, a) => n + (a.correct ? 1 : a.score), 0);
    const percent = Math.round((score / maxScore) * 1000) / 10;
    const result: ExamResultDto = {
      id: body.examId,
      workspaceId: wsId,
      workspaceName: ws.name,
      takenAt: this.#now().toISOString(),
      durationMin: body.durationMin,
      usedSec: body.usedSec,
      score,
      maxScore,
      percent,
      scale: body.scale,
      grade: gradeFor(percent, body.scale),
      weakTopics: weakTopics(body.questions, answers),
    };
    this.#db
      .prepare(
        `INSERT OR REPLACE INTO exam_results (id, workspace_id, taken_at, duration_min, used_sec, score, max_score, percent, scale, grade, weak_topics)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        result.id,
        wsId,
        result.takenAt,
        result.durationMin,
        result.usedSec,
        score,
        maxScore,
        percent,
        result.scale,
        result.grade,
        JSON.stringify(result.weakTopics),
      );
    return result;
  }

  /** Latest exam results (one workspace, or all). */
  results(wsId?: string, limit = 20): ExamResultDto[] {
    const rows = (
      wsId
        ? this.#db
            .prepare(
              "SELECT * FROM exam_results WHERE workspace_id = ? ORDER BY taken_at DESC LIMIT ?",
            )
            .all(wsId, limit)
        : this.#db.prepare("SELECT * FROM exam_results ORDER BY taken_at DESC LIMIT ?").all(limit)
    ) as ResultRow[];
    const names = new Map(this.#store.listWorkspaces().map((w) => [w.id, w.name]));
    return rows
      .filter((r) => names.has(r.workspace_id))
      .map((r) => ({
        id: r.id,
        workspaceId: r.workspace_id,
        workspaceName: names.get(r.workspace_id) ?? "",
        takenAt: r.taken_at,
        durationMin: r.duration_min,
        usedSec: r.used_sec,
        score: r.score,
        maxScore: r.max_score,
        percent: r.percent,
        scale: r.scale,
        grade: r.grade,
        weakTopics: JSON.parse(r.weak_topics) as ExamResultDto["weakTopics"],
      }));
  }
}

const hasMath = (s: string) => /\$[^$]+\$|\\\(|\\\[/.test(s);
const flat = (s: string) => s.replace(/\s+/g, " ").trim();

/** Every possible exam question per part. `shuffle` orders timeline items. */
export function examPools(
  objects: readonly LearningObject[],
  shuffle: <T>(xs: T[]) => T[],
): Record<ExamPart, ExamQuestion[]> {
  const pools: Record<ExamPart, ExamQuestion[]> = {
    cards: [],
    quiz: [],
    vocab: [],
    timeline: [],
    math: [],
  };
  for (const o of objects) {
    const topic = o.title;
    if (o.type === "deck") {
      for (const c of o.cards) {
        // Cloze cards: the prompt hides the answers, the answer is the full sentence.
        const prompt =
          c.kind === "cloze" ? c.front.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, "[…]") : c.front;
        const answer =
          c.kind === "cloze" ? c.front.replace(/\{\{c\d+::(.*?)(::.*?)?\}\}/g, "$1") : c.back;
        const part = hasMath(c.front) || hasMath(c.back) ? "math" : "cards";
        pools[part].push({
          id: `${o.id}.${c.id}`,
          part,
          objectId: o.id,
          itemId: c.id,
          topic,
          prompt,
          answer,
        });
      }
    } else if (o.type === "vocab") {
      for (const e of o.entries)
        pools.vocab.push({
          id: `${o.id}.${e.id}`,
          part: "vocab",
          objectId: o.id,
          itemId: e.id,
          topic,
          prompt: e.term,
          answer: e.translation,
          lang: o.langTo,
        });
    } else if (o.type === "quiz") {
      for (const q of o.questions)
        pools.quiz.push({
          id: `${o.id}.${q.id}`,
          part: "quiz",
          objectId: o.id,
          itemId: q.id,
          topic,
          kind: q.kind,
          prompt: q.prompt,
          ...(q.options ? { options: q.options } : {}),
          answer: q.answer,
        });
    } else if (o.type === "animation" && (o.kind === "timeline" || o.kind === "process")) {
      if (o.steps.length < 3) continue;
      // One ordering question per object, at most 8 steps (a window of consecutive steps).
      const steps = o.steps.slice(0, 8).map((s) => flat(s.title));
      const order = shuffle(steps.map((_, i) => i));
      pools.timeline.push({
        id: `${o.id}.order`,
        part: "timeline",
        objectId: o.id,
        itemId: "order",
        topic,
        prompt: o.title,
        items: order.map((i) => steps[i] ?? ""),
        // answer[k] = index in `items` of the k-th step in the right order
        answer: steps.map((_, k) => order.indexOf(k)),
      });
    }
  }
  return pools;
}
