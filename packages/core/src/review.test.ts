import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures/index.js";
import { createScheduler, isDue, reviewUnits, SrsStateSchema } from "./review.js";
import { LearningObjectSchema } from "./schemas.js";

const T0 = new Date("2026-11-26T08:00:00.000Z");
const DAY = 86_400_000;
const scheduler = createScheduler({ enableFuzz: false });

describe("reviewUnits", () => {
  it("gives reverse cards two directions", () => {
    const units = reviewUnits(LearningObjectSchema.parse(fixture("deck")));
    expect(units).toHaveLength(5);
    expect(units.filter((u) => u.itemId === "c2").map((u) => u.direction)).toEqual(["fwd", "rev"]);
  });
  it("trains vocab both ways", () => {
    expect(reviewUnits(LearningObjectSchema.parse(fixture("vocab")))).toHaveLength(6);
  });
  it("has no units for non-reviewable types", () => {
    expect(reviewUnits(LearningObjectSchema.parse(fixture("sheet")))).toEqual([]);
  });
});

describe("scheduler", () => {
  it("starts new and due now", () => {
    const s = scheduler.initial(T0);
    expect(s.phase).toBe("new");
    expect(isDue(s, T0)).toBe(true);
    expect(SrsStateSchema.safeParse(s).success).toBe(true);
    expect(scheduler.retrievability(s, T0)).toBe(0);
  });

  it("moves a good answer into learning, then review with growing intervals", () => {
    let s = scheduler.grade(scheduler.initial(T0), "good", T0).state;
    expect(s.phase).toBe("learning");
    expect(isDue(s, T0)).toBe(false);
    s = scheduler.grade(s, "good", new Date(s.due)).state;
    expect(s.phase).toBe("review");
    const first = Date.parse(s.due) - Date.parse(s.lastReview ?? "");
    s = scheduler.grade(s, "good", new Date(s.due)).state;
    const second = Date.parse(s.due) - Date.parse(s.lastReview ?? "");
    expect(second).toBeGreaterThan(first);
    expect(s.reps).toBe(3);
  });

  it("orders intervals again < hard < good < easy", () => {
    const reviewed = scheduler.grade(
      scheduler.grade(scheduler.initial(T0), "good", T0).state,
      "good",
      new Date(T0.getTime() + DAY),
    ).state;
    const at = new Date(reviewed.due);
    const p = scheduler.preview(reviewed, at);
    const t = (g: keyof typeof p) => Date.parse(p[g]);
    expect(t("again")).toBeLessThan(t("hard"));
    expect(t("hard")).toBeLessThan(t("good"));
    expect(t("good")).toBeLessThan(t("easy"));
  });

  it("counts lapses on again in review", () => {
    let s = scheduler.grade(scheduler.initial(T0), "easy", T0).state;
    expect(s.phase).toBe("review");
    s = scheduler.grade(s, "again", new Date(s.due)).state;
    expect(s.lapses).toBe(1);
    expect(s.phase).toBe("relearning");
  });

  it("returns the previous state and survives JSON round trips", () => {
    const init = scheduler.initial(T0);
    const out = scheduler.grade(init, "hard", T0);
    expect(out.previous).toEqual(init);
    const copy = SrsStateSchema.parse(JSON.parse(JSON.stringify(out.state)));
    expect(scheduler.grade(copy, "good", new Date(copy.due)).state.reps).toBe(2);
  });

  it("estimates retrievability that decays over time", () => {
    const s = scheduler.grade(scheduler.initial(T0), "easy", T0).state;
    const soon = scheduler.retrievability(s, new Date(T0.getTime() + DAY));
    const late = scheduler.retrievability(s, new Date(T0.getTime() + 60 * DAY));
    expect(soon).toBeGreaterThan(late);
    expect(soon).toBeLessThanOrEqual(1);
  });
});
