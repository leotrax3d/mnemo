import type { Direction } from "./review.js";
import { daysBetween } from "./study.js";

export const DEFAULT_DAILY_MIX_SECONDS = 15 * 60;

interface Activity {
  /** Stable identity of the material, including any review direction. */
  id: string;
  mode: string;
  expectedSeconds: number;
  /** Calendar date of a study-plan exam that covers this material. */
  examDate?: string;
}

export interface DailyMixReview extends Activity {
  /** ISO timestamp of the already-due FSRS item. */
  due: string;
}

export type DailyMixPractice = Activity;

export interface DailyMixWeakConcept {
  id: string;
  /** Number from 0 (least weak) to 1 (weakest). */
  weakness: number;
  /** Existing material that can be practiced immediately. */
  activities: readonly DailyMixPractice[];
}

export interface DailyMixInput {
  /** Current local calendar day, supplied by the caller. */
  today: string;
  budgetSeconds?: number;
  due: readonly DailyMixReview[];
  weak: readonly DailyMixWeakConcept[];
}

export type DailyMixStep =
  | ({ kind: "review" } & DailyMixReview)
  | ({ kind: "practice"; conceptId: string } & DailyMixPractice);

export interface DailyMixPlan {
  steps: DailyMixStep[];
  expectedSeconds: number;
  remainingSeconds: number;
  unscheduledReviewIds: string[];
  weakGaps: { conceptId: string; reason: "no-material" | "not-scheduled" }[];
}

const compareId = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);
const usable = ({ expectedSeconds }: Activity) =>
  Number.isSafeInteger(expectedSeconds) && expectedSeconds > 0;

function examUrgency(today: string, examDate: string | undefined): number {
  if (!examDate) return Infinity;
  const daysLeft = daysBetween(today, examDate);
  return daysLeft >= 0 && daysLeft <= 3 ? daysLeft : Infinity;
}

export function planDailyMix(input: DailyMixInput): DailyMixPlan {
  const budgetSeconds = input.budgetSeconds ?? DEFAULT_DAILY_MIX_SECONDS;
  if (!Number.isSafeInteger(budgetSeconds) || budgetSeconds < 0)
    throw new RangeError("Daily mix budget must be a non-negative whole number of seconds");

  const concepts = new Map<string, Set<string>>();
  const urgencyByActivity = new Map<string, number>();
  const dueIds = new Set(input.due.filter(usable).map(({ id }) => id));
  const candidates = [
    ...input.due.map((review) => ({
      step: { ...review, kind: "review" as const },
      rank: Date.parse(review.due),
    })),
    ...input.weak.flatMap(({ id, weakness, activities }) => {
      const ready = activities.filter(usable);
      const material = concepts.get(id) ?? new Set<string>();
      for (const { id: activityId, examDate } of ready) {
        material.add(activityId);
        const urgency = examUrgency(input.today, examDate);
        urgencyByActivity.set(
          activityId,
          Math.min(urgencyByActivity.get(activityId) ?? Infinity, urgency),
        );
      }
      concepts.set(id, material);
      return ready
        .filter(({ id }) => !dueIds.has(id))
        .map((activity) => ({
          step: { ...activity, kind: "practice" as const, conceptId: id },
          rank: -weakness,
        }));
    }),
  ]
    .filter(({ step }) => usable(step))
    .map((candidate) => ({
      ...candidate,
      urgency: Math.min(
        urgencyByActivity.get(candidate.step.id) ?? Infinity,
        examUrgency(input.today, candidate.step.examDate),
      ),
    }))
    .sort(
      (a, b) =>
        a.urgency - b.urgency ||
        Number(a.step.kind === "practice") - Number(b.step.kind === "practice") ||
        a.rank - b.rank ||
        compareId(a.step.id, b.step.id) ||
        compareId(a.step.mode, b.step.mode) ||
        a.step.expectedSeconds - b.step.expectedSeconds ||
        compareId(a.step.examDate ?? "", b.step.examDate ?? "") ||
        compareId(
          a.step.kind === "practice" ? a.step.conceptId : a.step.due,
          b.step.kind === "practice" ? b.step.conceptId : b.step.due,
        ),
    );
  const steps: DailyMixStep[] = [];
  const selected = new Set<string>();
  const covered = new Set<string>();
  const modes = new Set<string>();
  let remainingSeconds = budgetSeconds;

  const conceptsByActivity = new Map<string, string[]>();
  for (const [conceptId, activities] of concepts) {
    for (const activityId of activities) {
      const linked = conceptsByActivity.get(activityId) ?? [];
      linked.push(conceptId);
      conceptsByActivity.set(activityId, linked);
    }
  }

  function take(kind?: DailyMixStep["kind"], urgent = false, newMode = false): boolean {
    const candidate = candidates.find(
      ({ step, urgency }) =>
        (!urgent || Number.isFinite(urgency)) &&
        (!kind || step.kind === kind) &&
        (!newMode || !modes.has(step.mode)) &&
        step.expectedSeconds <= remainingSeconds &&
        !selected.has(step.id) &&
        (step.kind === "review" || !covered.has(step.conceptId)),
    );
    if (!candidate) return false;
    const { step } = candidate;
    steps.push(step);
    selected.add(step.id);
    modes.add(step.mode);
    remainingSeconds -= step.expectedSeconds;
    for (const conceptId of conceptsByActivity.get(step.id) ?? []) covered.add(conceptId);
    return true;
  }

  // Handle imminent exams first. Make room for one varied weak activity without
  // setting aside time that would go unused in a subject with few exercise modes.
  while (take(undefined, true)) {
    /* select another imminent activity */
  }
  if (take("review") && !take("practice", false, true)) take("practice");
  while (take("review", false, true) || take("review")) {
    /* fill with due work */
  }
  while (take("practice", false, true) || take("practice")) {
    /* fill remaining time */
  }

  return {
    steps,
    expectedSeconds: budgetSeconds - remainingSeconds,
    remainingSeconds,
    unscheduledReviewIds: [...new Set(input.due.map(({ id }) => id))]
      .filter((id) => !selected.has(id))
      .sort(compareId),
    weakGaps: [...concepts]
      .filter(([id]) => !covered.has(id))
      .sort(([a], [b]) => compareId(a, b))
      .map(([conceptId, material]) => ({
        conceptId,
        reason: material.size ? "not-scheduled" : "no-material",
      })),
  };
}

/** A step of `GET /subjects/:id/daily-mix`: a plan step plus the item it reviews. */
export type DailyMixRouteStep = DailyMixStep & {
  objectId: string;
  itemId: string;
  /** Core FSRS steps only. */
  direction?: Direction;
  /** Learning-mode plugin name for plugin review steps (`mode` is the same name). */
  plugin?: string;
};

export type DailyMixResponse = Omit<DailyMixPlan, "steps"> & { steps: DailyMixRouteStep[] };
