import {
  Rating,
  State,
  createEmptyCard,
  fsrs,
  generatorParameters,
  type Card,
  type FSRS,
  type Grade as FsrsGrade,
} from "ts-fsrs";
import { z } from "zod";
import type { LearningObject } from "./schemas.js";

/* ------------------------------------------------------------------ units */

/** fwd = front→back / term→translation, rev = the other way round. */
export const DIRECTIONS = ["fwd", "rev"] as const;
export type Direction = (typeof DIRECTIONS)[number];

export interface ReviewUnit {
  itemId: string;
  direction: Direction;
}

/** Every schedulable unit of an object. Reverse cards and vocab entries train both ways. */
export function reviewUnits(obj: LearningObject): ReviewUnit[] {
  if (obj.type === "deck") {
    return obj.cards.flatMap((c): ReviewUnit[] =>
      c.kind === "reverse"
        ? [
            { itemId: c.id, direction: "fwd" },
            { itemId: c.id, direction: "rev" },
          ]
        : [{ itemId: c.id, direction: "fwd" }],
    );
  }
  if (obj.type === "vocab") {
    return obj.entries.flatMap((e): ReviewUnit[] => [
      { itemId: e.id, direction: "fwd" },
      { itemId: e.id, direction: "rev" },
    ]);
  }
  if (obj.type === "image_occlusion") {
    // Proposed masks wait for the user's confirmation before they are scheduled.
    return obj.masks.filter((m) => !m.proposed).map((m) => ({ itemId: m.id, direction: "fwd" }));
  }
  if (obj.type === "math_generator") {
    return obj.templates.map((t) => ({ itemId: t.id, direction: "fwd" }));
  }
  return [];
}

export const REVIEWABLE_TYPES = ["deck", "vocab", "image_occlusion", "math_generator"] as const;

export function isReviewable(type: LearningObject["type"]): boolean {
  return (REVIEWABLE_TYPES as readonly string[]).includes(type);
}

/* ------------------------------------------------------------------ state */

export const GRADES = ["again", "hard", "good", "easy"] as const;
export type Grade = (typeof GRADES)[number];

export const SRS_STATES = ["new", "learning", "review", "relearning"] as const;
export type SrsPhase = (typeof SRS_STATES)[number];

/** JSON-friendly FSRS memory state of one review unit. */
export const SrsStateSchema = z.strictObject({
  due: z.iso.datetime({ offset: true }),
  stability: z.number().min(0),
  difficulty: z.number().min(0),
  elapsedDays: z.number().min(0),
  scheduledDays: z.number().min(0),
  learningSteps: z.number().int().min(0),
  reps: z.number().int().min(0),
  lapses: z.number().int().min(0),
  phase: z.enum(SRS_STATES),
  lastReview: z.iso.datetime({ offset: true }).nullable(),
});
export type SrsState = z.infer<typeof SrsStateSchema>;

const GRADE_TO_RATING: Record<Grade, FsrsGrade> = {
  again: Rating.Again,
  hard: Rating.Hard,
  good: Rating.Good,
  easy: Rating.Easy,
};
const PHASES: Record<State, SrsPhase> = {
  [State.New]: "new",
  [State.Learning]: "learning",
  [State.Review]: "review",
  [State.Relearning]: "relearning",
};
const PHASE_TO_STATE: Record<SrsPhase, State> = {
  new: State.New,
  learning: State.Learning,
  review: State.Review,
  relearning: State.Relearning,
};

function fromCard(card: Card): SrsState {
  return {
    due: card.due.toISOString(),
    stability: card.stability,
    difficulty: card.difficulty,
    elapsedDays: card.elapsed_days,
    scheduledDays: card.scheduled_days,
    learningSteps: card.learning_steps,
    reps: card.reps,
    lapses: card.lapses,
    phase: PHASES[card.state],
    lastReview: card.last_review ? card.last_review.toISOString() : null,
  };
}

function toCard(s: SrsState): Card {
  return {
    due: new Date(s.due),
    stability: s.stability,
    difficulty: s.difficulty,
    elapsed_days: s.elapsedDays,
    scheduled_days: s.scheduledDays,
    learning_steps: s.learningSteps,
    reps: s.reps,
    lapses: s.lapses,
    state: PHASE_TO_STATE[s.phase],
    ...(s.lastReview ? { last_review: new Date(s.lastReview) } : {}),
  };
}

/* ------------------------------------------------------------------ scheduler */

export interface SchedulerOptions {
  /** Target recall probability, 0.7-0.97. Default 0.9. */
  desiredRetention?: number;
  /** Cap in days. Default 36500. */
  maximumInterval?: number;
  /** Randomize longer intervals a little. Default true; tests turn it off. */
  enableFuzz?: boolean;
}

export interface ReviewOutcome {
  state: SrsState;
  /** State before the review, for the review log and undo. */
  previous: SrsState;
  grade: Grade;
  reviewedAt: string;
}

export interface Scheduler {
  /** State for a never-reviewed unit, due now. */
  initial(now: Date): SrsState;
  grade(state: SrsState, grade: Grade, now: Date): ReviewOutcome;
  /** Next due date per grade, for button labels like "Good · 3d". */
  preview(state: SrsState, now: Date): Record<Grade, string>;
  /** Estimated recall probability at `now`, 0-1. New units return 0. */
  retrievability(state: SrsState, now: Date): number;
}

export function createScheduler(opts: SchedulerOptions = {}): Scheduler {
  const f: FSRS = fsrs(
    generatorParameters({
      request_retention: opts.desiredRetention ?? 0.9,
      maximum_interval: opts.maximumInterval ?? 36500,
      enable_fuzz: opts.enableFuzz ?? true,
    }),
  );
  return {
    initial: (now) => fromCard(createEmptyCard(now)),
    grade(state, grade, now) {
      const { card } = f.next(toCard(state), now, GRADE_TO_RATING[grade]);
      return { state: fromCard(card), previous: state, grade, reviewedAt: now.toISOString() };
    },
    preview(state, now) {
      const card = toCard(state);
      const out = {} as Record<Grade, string>;
      for (const g of GRADES) out[g] = f.next(card, now, GRADE_TO_RATING[g]).card.due.toISOString();
      return out;
    },
    retrievability(state, now) {
      if (state.phase === "new") return 0;
      return f.get_retrievability(toCard(state), now, false);
    },
  };
}

export function isDue(state: SrsState, now: Date): boolean {
  return Date.parse(state.due) <= now.getTime();
}
