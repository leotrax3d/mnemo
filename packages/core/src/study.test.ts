import { describe, expect, it } from "vitest";
import {
  BASE_RETENTION,
  EXAM_RETENTION,
  assessPlan,
  daysBetween,
  gradeFor,
  introDays,
  planNewPerDay,
  planRetention,
  weakTopics,
} from "./study.js";

describe("plan math", () => {
  it("counts calendar days, across months and DST", () => {
    expect(daysBetween("2026-11-28", "2026-11-28")).toBe(0);
    expect(daysBetween("2026-11-28", "2026-12-05")).toBe(7);
    expect(daysBetween("2026-03-28", "2026-03-30")).toBe(2);
    expect(daysBetween("2026-12-05", "2026-11-28")).toBe(-7);
  });

  it("raises desired retention as the exam approaches", () => {
    expect(planRetention(60)).toBe(BASE_RETENTION);
    expect(planRetention(21)).toBe(BASE_RETENTION);
    expect(planRetention(3)).toBe(EXAM_RETENTION);
    expect(planRetention(0)).toBe(EXAM_RETENTION);
    const mid = planRetention(12);
    expect(mid).toBeGreaterThan(BASE_RETENTION);
    expect(mid).toBeLessThan(EXAM_RETENTION);
    // Monotonic: fewer days left, never lower retention.
    for (let d = 30; d > 0; d--)
      expect(planRetention(d - 1)).toBeGreaterThanOrEqual(planRetention(d));
  });

  it("introduces all new cards before a review-only buffer", () => {
    expect(introDays(10)).toBe(8);
    expect(introDays(2)).toBe(1);
    expect(introDays(1)).toBe(1);
    expect(planNewPerDay(160, 10)).toBe(20);
    expect(planNewPerDay(0, 10)).toBe(0);
    expect(planNewPerDay(5, 30)).toBe(1);
    // Over the intro days, the daily quota covers everything.
    for (const [n, d] of [
      [100, 7],
      [333, 40],
      [1, 1],
    ] as const)
      expect(planNewPerDay(n, d) * introDays(d)).toBeGreaterThanOrEqual(n);
  });

  it("builds today's target from due reviews and remaining new cards", () => {
    const a = assessPlan({
      today: "2026-11-28",
      examDate: "2026-12-08",
      newRemaining: 160,
      dueToday: 30,
      introducedToday: 0,
      secondsPerReview: 10,
    });
    expect(a).toMatchObject({ daysLeft: 10, newPerDay: 20, newToday: 20, dailyTarget: 50 });
    expect(a.estMinutes).toBe(Math.ceil(((30 + 40) * 10) / 60));
    expect(a.realistic).toBe(true);
  });

  it("counts cards already introduced today toward the quota", () => {
    const a = assessPlan({
      today: "2026-11-28",
      examDate: "2026-12-08",
      newRemaining: 150,
      dueToday: 0,
      introducedToday: 10,
      secondsPerReview: 10,
    });
    expect(a.newPerDay).toBe(20);
    expect(a.newToday).toBe(10);
  });

  it("flags unrealistic plans", () => {
    const base = { today: "2026-11-28", dueToday: 0, introducedToday: 0, secondsPerReview: 12 };
    expect(assessPlan({ ...base, examDate: "2026-11-30", newRemaining: 500 }).warnings).toContain(
      "too-many-new",
    );
    expect(
      assessPlan({ ...base, examDate: "2026-12-30", newRemaining: 0, dueToday: 900 }).warnings,
    ).toContain("too-long");
    const past = assessPlan({ ...base, examDate: "2026-11-20", newRemaining: 10 });
    expect(past.warnings).toContain("past");
    expect(past.realistic).toBe(false);
    expect(assessPlan({ ...base, examDate: "2026-11-28", newRemaining: 10 }).warnings).toContain(
      "today",
    );
  });
});

describe("exam grading", () => {
  it("maps percentages to grades per scale", () => {
    expect(gradeFor(95, "de")).toBe("1");
    expect(gradeFor(81, "de")).toBe("2");
    expect(gradeFor(66.9, "de")).toBe("4");
    expect(gradeFor(10, "de")).toBe("6");
    expect(gradeFor(85, "us")).toBe("B");
    expect(gradeFor(42.4, "percent")).toBe("42%");
  });

  it("lists weak topics worst first with missed items", () => {
    const q = (id: string, topic: string, part: "cards" | "quiz" = "cards") => ({
      id,
      part,
      topic,
      objectId: topic === "Cells" ? "o1" : "o2",
      itemId: `i${id}`,
    });
    const questions = [q("1", "Cells"), q("2", "Cells"), q("3", "Genes"), q("4", "Genes", "quiz")];
    const answers = [
      { questionId: "1", correct: false, score: 0 },
      { questionId: "2", correct: true, score: 1 },
      { questionId: "3", correct: false, score: 0 },
      { questionId: "4", correct: false, score: 0 },
    ];
    const weak = weakTopics(questions, answers);
    expect(weak.map((w) => w.topic)).toEqual(["Genes", "Cells"]);
    expect(weak[0]?.itemIds).toEqual(["i3"]);
  });
});
