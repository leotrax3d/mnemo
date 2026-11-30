import Fastify, { type FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { registerDailyMixRoutes } from "./daily-mix-routes.js";
import { installErrorHandler } from "./http.js";
import { testClock, testContext } from "./test-utils.js";

describe("daily mix route", () => {
  const clock = testClock();
  let app: FastifyInstance;
  let ctx: Awaited<ReturnType<typeof testContext>>;
  let subjectId: string;
  let url: string;

  beforeEach(async () => {
    ctx = await testContext({ now: clock.now });
    subjectId = ctx.store.createWorkspace({ name: "Biology" }).id;
    url = `/subjects/${subjectId}/daily-mix`;
    app = Fastify();
    installErrorHandler(app);
    registerDailyMixRoutes(app, ctx);
  });

  afterEach(async () => {
    await app.close();
    await ctx.cleanup();
  });

  function addDeck(subject: string, id: string, due: string) {
    ctx.store.createObject(subject, {
      id,
      type: "deck",
      title: id,
      cards: [
        { id: "card", kind: "reverse", front: "Which topic?", back: "Plants." },
        { id: "new", front: "Another topic?", back: "Animals." },
      ],
    });
    const state = ctx.scheduler.initial(new Date(due));
    ctx.reviews.importStates(subject, id, [
      { itemId: "card", direction: "fwd", state },
      { itemId: "card", direction: "rev", state },
    ]);
  }

  it("plans due review units for this subject and preserves both directions", async () => {
    addDeck(subjectId, "plants", "2026-11-25T09:00:00.000Z");
    addDeck(subjectId, "future", "2026-12-01T09:00:00.000Z");
    addDeck(
      ctx.store.createWorkspace({ name: "Other subject" }).id,
      "other",
      "2026-11-24T09:00:00.000Z",
    );

    const response = await app.inject(url);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      steps: [
        {
          kind: "review",
          id: "plants:card:fwd",
          objectId: "plants",
          itemId: "card",
          direction: "fwd",
          mode: "deck",
          expectedSeconds: 12,
        },
        { kind: "review", id: "plants:card:rev", direction: "rev" },
      ],
      expectedSeconds: 24,
      remainingSeconds: 876,
      unscheduledReviewIds: [],
      weakGaps: [],
    });
    expect((await app.inject(url)).json()).toEqual(response.json());
    expect(ctx.reviews.stats(subjectId, 1).totals.reviews).toBe(0);
  });

  it("prioritizes the imminent exam's selected material within the requested budget", async () => {
    addDeck(subjectId, "general", "2026-11-24T09:00:00.000Z");
    addDeck(subjectId, "planned", "2026-11-25T09:00:00.000Z");
    const duration = url + "?durationSeconds=12";
    expect((await app.inject(duration)).json()).toMatchObject({
      steps: [{ objectId: "general" }],
    });

    ctx.study.putPlan(subjectId, { examDate: "2026-11-27", objectIds: ["planned"] });
    const response = await app.inject(duration);
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      steps: [{ objectId: "planned", examDate: "2026-11-27" }],
      expectedSeconds: 12,
      remainingSeconds: 0,
      unscheduledReviewIds: ["general:card:fwd", "general:card:rev", "planned:card:rev"],
    });
  });

  it("returns an empty plan and rejects invalid budgets and subject IDs", async () => {
    expect((await app.inject(url)).json()).toEqual({
      steps: [],
      expectedSeconds: 0,
      remainingSeconds: 900,
      unscheduledReviewIds: [],
      weakGaps: [],
    });
    for (const invalid of ["0", "3601", "3.5", "abc", ""]) {
      expect((await app.inject(url + "?durationSeconds=" + invalid)).statusCode).toBe(400);
    }
    expect((await app.inject("/subjects/missing/daily-mix")).statusCode).toBe(404);
  });
});
