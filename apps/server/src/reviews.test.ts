import { NotFoundError, ValidationError } from "@mnemo/core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { localDay } from "./reviews.js";
import { createBody, testClock, testContext } from "./test-utils.js";

const DAY = 86_400_000;

describe("ReviewService", () => {
  const clock = testClock();
  let ctx: Awaited<ReturnType<typeof testContext>>;
  let wsId: string;
  let deckId: string;

  beforeEach(async () => {
    clock.set("2026-11-26T09:00:00.000Z");
    ctx = await testContext({ now: clock.now });
    wsId = ctx.store.createWorkspace({ name: "Bio" }).id;
    deckId = ctx.store.createObject(wsId, createBody("deck")).id;
    ctx.store.createObject(wsId, createBody("sheet"));
  });
  afterEach(() => ctx.cleanup());

  it("queues every unit as new, capped by newLimit", () => {
    const q = ctx.reviews.due(wsId, { limit: 100, newLimit: 20 });
    expect(q.items).toHaveLength(5); // 4 cards, one of them reverse
    expect(q.items.every((i) => i.isNew)).toBe(true);
    expect(ctx.reviews.due(wsId, { limit: 100, newLimit: 2 }).items).toHaveLength(2);
  });

  it("grades, schedules and takes reviewed units out of the queue", () => {
    const res = ctx.reviews.record(wsId, {
      objectId: deckId,
      itemId: "c1",
      direction: "fwd",
      grade: "easy",
    });
    expect(res.state.phase).toBe("review");
    expect(Date.parse(res.state.due)).toBeGreaterThan(clock.now().getTime() + DAY);
    expect(Object.keys(res.preview)).toEqual(["again", "hard", "good", "easy"]);
    const q = ctx.reviews.due(wsId, { limit: 100, newLimit: 20 });
    expect(q.items.find((i) => i.itemId === "c1")).toBeUndefined();

    clock.set(res.state.due);
    const later = ctx.reviews.due(wsId, { limit: 100, newLimit: 0 });
    expect(later).toMatchObject({ dueCount: 1, newCount: 0 });
    expect(later.items[0]).toMatchObject({ itemId: "c1", isNew: false });
  });

  it("tracks both directions of a reverse card independently", () => {
    ctx.reviews.record(wsId, { objectId: deckId, itemId: "c2", direction: "fwd", grade: "good" });
    const left = ctx.reviews
      .due(wsId, { limit: 100, newLimit: 20 })
      .items.filter((i) => i.itemId === "c2");
    expect(left.map((i) => i.direction)).toEqual(["rev"]);
  });

  it("respects the daily new-item budget", () => {
    ctx.reviews.record(wsId, { objectId: deckId, itemId: "c1", direction: "fwd", grade: "good" });
    ctx.reviews.record(wsId, { objectId: deckId, itemId: "c3", direction: "fwd", grade: "good" });
    expect(ctx.reviews.due(wsId, { limit: 100, newLimit: 3 }).newCount).toBe(1);
  });

  it("validates the unit", () => {
    expect(() =>
      ctx.reviews.record(wsId, { objectId: deckId, itemId: "zz", direction: "fwd", grade: "good" }),
    ).toThrow(NotFoundError);
    expect(() =>
      ctx.reviews.record(wsId, { objectId: deckId, itemId: "c1", direction: "rev", grade: "good" }),
    ).toThrow(/no "rev" side/);
    const sheetId = ctx.store.listObjects(wsId, "sheet")[0]?.id ?? "";
    expect(() =>
      ctx.reviews.record(wsId, {
        objectId: sheetId,
        itemId: "s1",
        direction: "fwd",
        grade: "good",
      }),
    ).toThrow(ValidationError);
  });

  it("drops states of removed items from the queue but keeps the log", () => {
    const res = ctx.reviews.record(wsId, {
      objectId: deckId,
      itemId: "c1",
      direction: "fwd",
      grade: "again",
    });
    ctx.store.removeItems(wsId, deckId, ["c1"]);
    clock.set(res.state.due);
    expect(ctx.reviews.due(wsId, { limit: 100, newLimit: 0 }).dueCount).toBe(0);
    expect(ctx.reviews.stats(wsId, 7).totals.reviews).toBe(1);
  });

  it("aggregates daily stats and streaks", () => {
    for (const offset of [-2, -1, 0]) {
      clock.set(new Date(Date.parse("2026-11-26T09:00:00.000Z") + offset * DAY).toISOString());
      ctx.reviews.record(wsId, {
        objectId: deckId,
        itemId: "c4",
        direction: "fwd",
        grade: "again",
        durationMs: 3000,
      });
    }
    ctx.reviews.record(wsId, {
      objectId: deckId,
      itemId: "c1",
      direction: "fwd",
      grade: "good",
      durationMs: 1000,
    });
    const stats = ctx.reviews.stats(wsId, 7);
    expect(stats.daily).toHaveLength(7);
    const today = stats.daily.at(-1);
    expect(today).toMatchObject({
      day: localDay(clock.now()),
      reviews: 2,
      again: 1,
      good: 1,
      newItems: 1,
      timeMs: 4000,
    });
    expect(stats.streak).toBe(3);
    expect(stats.totals).toMatchObject({ items: 5, learned: 2, reviews: 4 });

    clock.advance(DAY); // no review yet today: streak still counts from yesterday
    expect(ctx.reviews.stats(wsId, 7).streak).toBe(3);
    clock.advance(DAY);
    expect(ctx.reviews.stats(wsId, 7).streak).toBe(0);
  });

  it("keeps review state across restarts", async () => {
    ctx.reviews.record(wsId, { objectId: deckId, itemId: "c1", direction: "fwd", grade: "good" });
    await ctx.close();
    const again = await testContext({ dataRoot: ctx.dataRoot, now: clock.now });
    try {
      expect(again.reviews.stats(wsId, 1).totals.learned).toBe(1);
    } finally {
      await again.close();
    }
    ctx = await testContext({ dataRoot: ctx.dataRoot, now: clock.now });
  });
});

describe("SessionIndex", () => {
  it("upserts and lists sessions", async () => {
    const ctx = await testContext();
    const base = {
      workspaceId: "ws1",
      provider: "claude-code",
      model: null,
      resumeId: null,
      createdAt: "2026-11-26T09:00:00.000Z",
    };
    ctx.sessions.upsert({
      ...base,
      id: "s1",
      title: "First",
      updatedAt: "2026-11-26T09:00:00.000Z",
    });
    ctx.sessions.upsert({
      ...base,
      id: "s2",
      title: "Second",
      updatedAt: "2026-11-26T10:00:00.000Z",
    });
    ctx.sessions.upsert({
      ...base,
      id: "s1",
      title: "First, renamed",
      resumeId: "r1",
      updatedAt: "2026-11-26T11:00:00.000Z",
    });
    expect(ctx.sessions.list("ws1").map((s) => s.id)).toEqual(["s1", "s2"]);
    expect(ctx.sessions.get("s1")).toMatchObject({ title: "First, renamed", resumeId: "r1" });
    ctx.sessions.remove("s2");
    expect(ctx.sessions.list("ws1")).toHaveLength(1);
    await ctx.cleanup();
  });
});
