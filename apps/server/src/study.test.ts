import type { ExamDto, PlanSummary, StatsOverview } from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { testClock, testContext } from "./test-utils.js";

const clock = testClock("2026-11-28T09:00:00.000Z");
let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;
let wsId: string;
let deckId: string;

function cards(n: number) {
  return Array.from({ length: n }, (_, i) => ({
    kind: "basic",
    front: `Question number ${i + 1}?`,
    back: `Answer ${i + 1}`,
  }));
}

beforeEach(async () => {
  clock.set("2026-11-28T09:00:00.000Z");
  ctx = await testContext({ now: clock.now });
  app = buildApp({ ctx });
  await app.ready();
  wsId = ctx.store.createWorkspace({ name: "Bio" }).id;
  deckId = ctx.store.createObject(wsId, { type: "deck", title: "Cells", cards: cards(40) }).id;
});
afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

describe("study plan", () => {
  it("stores the plan as plan.json and spreads new cards until the exam", async () => {
    const res = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${wsId}/plan`,
      payload: { examDate: "2026-12-08", objectIds: [deckId] },
    });
    expect(res.statusCode).toBe(200);
    const s = res.json<PlanSummary>();
    // 40 new cards, 10 days left, 2-day review buffer: 5 a day.
    expect(s).toMatchObject({ daysLeft: 10, newRemaining: 40, newPerDay: 5, newToday: 5 });
    expect(s.desiredRetention).toBeGreaterThan(0.9);

    // The due queue follows the plan even with a lower client limit, and a higher one too.
    const q = ctx.reviews.due(wsId, { limit: 100, newLimit: 2 });
    expect(q.newCount).toBe(5);
    const get = await app.inject({ url: `/api/workspaces/${wsId}/plan` });
    expect(get.json<{ summary: PlanSummary }>().summary.plan.examDate).toBe("2026-12-08");
  });

  it("uses the plan's higher retention near the exam: shorter intervals", () => {
    const first = ctx.store.getObject(wsId, deckId);
    const itemId = first.type === "deck" ? (first.cards[0]?.id ?? "") : "";
    const grade = () =>
      ctx.reviews.record(wsId, { objectId: deckId, itemId, direction: "fwd", grade: "good" });
    // Without a plan.
    grade();
    clock.advance(86_400_000);
    const free = new Date(grade().state.due).getTime() - clock.now().getTime();

    const ws2 = ctx.store.createWorkspace({ name: "Chem" }).id;
    const deck2 = ctx.store.createObject(ws2, { type: "deck", title: "Atoms", cards: cards(1) });
    ctx.study.putPlan(ws2, { examDate: "2026-11-30", objectIds: [] });
    const item2 = deck2.type === "deck" ? (deck2.cards[0]?.id ?? "") : "";
    clock.set("2026-11-28T09:00:00.000Z");
    const g2 = () =>
      ctx.reviews.record(ws2, {
        objectId: deck2.id,
        itemId: item2,
        direction: "fwd",
        grade: "good",
      });
    g2();
    clock.advance(86_400_000);
    const planned = new Date(g2().state.due).getTime() - clock.now().getTime();
    expect(planned).toBeLessThan(free);
  });

  it("rejects unknown objects and shows plans in the stats overview", async () => {
    const bad = await app.inject({
      method: "PUT",
      url: `/api/workspaces/${wsId}/plan`,
      payload: { examDate: "2026-12-08", objectIds: ["nope"] },
    });
    expect(bad.statusCode).toBe(400);
    ctx.store.createObject(wsId, { type: "deck", title: "More", cards: cards(40) });
    ctx.study.putPlan(wsId, { examDate: "2026-11-29", objectIds: [] });
    const o = (await app.inject({ url: "/api/stats/overview" })).json<StatsOverview>();
    expect(o.plans?.[0]).toMatchObject({ workspaceName: "Bio", daysLeft: 1 });
    expect(o.plans?.[0]?.warnings).toContain("too-many-new");
    await app.inject({ method: "DELETE", url: `/api/workspaces/${wsId}/plan` });
    expect(ctx.study.summary(wsId)).toBeNull();
  });
});

describe("exam simulation", () => {
  it("builds a mixed exam, reports missing parts and stores the result", async () => {
    ctx.store.createObject(wsId, {
      type: "quiz",
      title: "Quiz",
      questions: [
        {
          kind: "truefalse",
          prompt: "Cells have walls?",
          answer: false,
          explanation: "Plants do.",
        },
      ],
    });
    ctx.store.createObject(wsId, {
      type: "animation",
      title: "Mitosis",
      kind: "timeline",
      steps: ["Prophase", "Metaphase", "Anaphase", "Telophase"].map((title) => ({
        title,
        text: title,
      })),
    });
    const res = await app.inject({
      method: "POST",
      url: `/api/workspaces/${wsId}/exams`,
      payload: { durationMin: 20, mix: { cards: 5, quiz: 3, timeline: 1, vocab: 2 } },
    });
    expect(res.statusCode).toBe(201);
    const exam = res.json<ExamDto>();
    expect(exam.questions).toHaveLength(7);
    expect(exam.missing).toEqual(["vocab"]);
    const order = exam.questions.find((q) => q.part === "timeline");
    if (order?.part !== "timeline") throw new Error("no timeline question");
    expect(order.answer.map((i) => order.items[i])).toEqual([
      "Prophase",
      "Metaphase",
      "Anaphase",
      "Telophase",
    ]);

    const submit = await app.inject({
      method: "POST",
      url: `/api/workspaces/${wsId}/exams/results`,
      payload: {
        examId: exam.id,
        durationMin: 20,
        usedSec: 600,
        scale: "de",
        answers: exam.questions.map((q, i) => ({
          questionId: q.id,
          correct: i < 5,
          score: i < 5 ? 1 : 0,
        })),
        questions: exam.questions.map((q) => ({
          id: q.id,
          part: q.part,
          topic: q.topic,
          objectId: q.objectId,
          itemId: q.itemId,
        })),
      },
    });
    expect(submit.statusCode).toBe(201);
    expect(submit.json()).toMatchObject({ score: 5, maxScore: 7, percent: 71.4, grade: "3" });
    const list = await app.inject({ url: `/api/workspaces/${wsId}/exams/results` });
    expect(list.json()).toHaveLength(1);
  });

  it("refuses an exam without material", async () => {
    const res = await app.inject({
      method: "POST",
      url: `/api/workspaces/${wsId}/exams`,
      payload: { durationMin: 10, mix: { vocab: 5 } },
    });
    expect(res.statusCode).toBe(400);
  });
});
