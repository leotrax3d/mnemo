import { describe, expect, it } from "vitest";
import { planDailyMix, type DailyMixReview } from "./daily-mix.js";

const today = "2026-11-29";
const review = (id: string, extra: Partial<DailyMixReview> = {}): DailyMixReview => ({
  id,
  mode: "cards",
  due: "2026-11-28T12:00:00Z",
  expectedSeconds: 45,
  ...extra,
});
const activity = (id: string, mode = "sort", expectedSeconds = 60) => ({
  id,
  mode,
  expectedSeconds,
});
const ids = ({ steps }: ReturnType<typeof planDailyMix>) => steps.map(({ id }) => id);

describe("daily mix", () => {
  it("defaults to fifteen minutes and keeps the mix inside the estimate", () => {
    const plan = planDailyMix({
      today,
      due: Array.from({ length: 25 }, (_, n) => review(`review-${n}`)),
      weak: [{ id: "fractions", weakness: 0.8, activities: [activity("sort-fractions")] }],
    });
    expect(ids(plan).slice(0, 2)).toEqual(["review-0", "sort-fractions"]);
    expect(plan.expectedSeconds).toBe(870);
    expect(plan.remainingSeconds).toBe(30);
    expect(plan.unscheduledReviewIds).toHaveLength(7);
    expect(plan.weakGaps).toEqual([]);
  });

  it("honors imminent plans ahead of older due items and ignores past exams", () => {
    const plan = planDailyMix({
      today,
      budgetSeconds: 150,
      due: [
        review("due-old", { due: "2026-10-01T00:00:00Z", examDate: "2026-11-25" }),
        review("exam-due", { examDate: "2026-11-30" }),
      ],
      weak: [
        {
          id: "calculus",
          weakness: 0.4,
          activities: [{ ...activity("exam-practice"), examDate: today }],
        },
      ],
    });
    expect(ids(plan)).toEqual(["exam-practice", "exam-due", "due-old"]);
  });

  it("breaks ties consistently and prefers another mode when one fits", () => {
    const weak = [
      { id: "a", weakness: 0.8, activities: [activity("a1"), activity("a2")] },
      { id: "b", weakness: 0.8, activities: [activity("b1"), activity("b2", "compare")] },
    ];
    const due = [review("2"), review("1")];
    const input = { today, due, weak, budgetSeconds: 210 };
    const plan = planDailyMix(input);
    expect(ids(plan)).toEqual(["1", "a1", "2", "b2"]);
    expect(
      planDailyMix({
        ...input,
        due: [...due].reverse(),
        weak: [...weak].reverse().map((concept) => ({
          ...concept,
          activities: [...concept.activities].reverse(),
        })),
      }),
    ).toEqual(plan);
  });

  it("includes weak practice when it fits alongside a due review in a short session", () => {
    const plan = planDailyMix({
      today,
      budgetSeconds: 105,
      due: [review("older", { due: "2026-11-27T12:00:00Z" }), review("newer")],
      weak: [{ id: "fractions", weakness: 1, activities: [activity("sort-fractions")] }],
    });
    expect(ids(plan)).toEqual(["older", "sort-fractions"]);
    expect(plan.remainingSeconds).toBe(0);
  });

  it("preserves exam priority when due review covers planned weak practice", () => {
    const plan = planDailyMix({
      today,
      budgetSeconds: 45,
      due: [review("older", { due: "2026-11-27T12:00:00Z" }), review("planned")],
      weak: [
        {
          id: "fractions",
          weakness: 1,
          activities: [{ ...activity("planned"), examDate: today }],
        },
      ],
    });
    expect(plan.steps).toMatchObject([{ id: "planned", kind: "review" }]);
    expect(plan.weakGaps).toEqual([]);
  });

  it("uses the scheduled review for shared material and reports missing and deferred work", () => {
    const shared = activity("alpha");
    const input = {
      today,
      budgetSeconds: 90,
      due: [review("alpha"), review("alpha"), review("huge", { expectedSeconds: 1000 })],
      weak: [
        { id: "linked", weakness: 1, activities: [{ ...shared, examDate: today }] },
        { id: "linked-too", weakness: 1, activities: [shared] },
        { id: "missing", weakness: 1, activities: [] },
        { id: "deferred", weakness: 1, activities: [activity("long")] },
      ],
    };
    expect(planDailyMix(input)).toMatchObject({
      steps: [{ id: "alpha", kind: "review" }],
      unscheduledReviewIds: ["huge"],
      weakGaps: [
        { conceptId: "deferred", reason: "not-scheduled" },
        { conceptId: "missing", reason: "no-material" },
      ],
      remainingSeconds: 45,
    });
    expect(planDailyMix({ ...input, budgetSeconds: 0 }).steps).toEqual([]);
    expect(() => planDailyMix({ ...input, budgetSeconds: NaN })).toThrow(RangeError);
  });
});
