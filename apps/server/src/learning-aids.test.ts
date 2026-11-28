import type { ConfusionPair, ConfusionReport, FeynmanResult } from "@mnemo/core";
import {
  EventQueue,
  type AgentEvent,
  type AgentProvider,
  type SendMessage,
} from "@mnemo/providers";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { parseFeynman } from "./learning-aids.js";
import { testContext } from "./test-utils.js";

const sent: SendMessage[] = [];
let reply = "";
const provider: AgentProvider = {
  id: "claude-code",
  capabilities: { vision: false, tools: true, resume: false },
  detect: () => Promise.resolve({ available: true }),
  startSession: (opts) =>
    Promise.resolve({
      id: opts.sessionId,
      resumeId: undefined,
      send(msg) {
        sent.push(msg);
        const q = new EventQueue<AgentEvent>();
        q.push({ type: "text", delta: reply });
        q.push({ type: "done" });
        q.end();
        return q;
      },
      interrupt: () => Promise.resolve(),
      close: () => Promise.resolve(),
    }),
};

let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;
let wsId: string;
let deckId: string;

beforeEach(async () => {
  sent.length = 0;
  ctx = await testContext({ providers: () => [provider] });
  app = buildApp({ ctx });
  await app.ready();
  wsId = ctx.store.createWorkspace({ name: "Bio" }).id;
  const deck = ctx.store.createObject(wsId, {
    type: "deck",
    title: "Cell division",
    cards: [
      { kind: "basic", front: "Two identical daughter cells?", back: "Mitosis" },
      { kind: "basic", front: "Four gametes?", back: "Meiosis" },
    ],
  });
  deckId = deck.id;
});
afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

describe("confusions", () => {
  it("counts a pair each time and lists it at the threshold, until dismissed", async () => {
    const obj = ctx.store.getObject(wsId, deckId);
    const [mitosis, meiosis] = obj.type === "deck" ? obj.cards : [];
    const report = () =>
      app.inject({
        method: "POST",
        url: `/api/workspaces/${wsId}/confusions`,
        payload: { objectId: deckId, itemId: mitosis?.id, direction: "fwd", given: "meiosis" },
      });
    const r1 = (await report()).json<ConfusionReport>();
    expect(r1).toMatchObject({
      match: { itemId: meiosis?.id, label: "Four gametes?" },
      count: 1,
      suggest: false,
    });
    await report();
    expect((await app.inject({ url: `/api/workspaces/${wsId}/confusions` })).json()).toEqual([]);
    const r3 = (await report()).json<ConfusionReport>();
    expect(r3.suggest).toBe(true);
    const pairs = (await app.inject({ url: `/api/workspaces/${wsId}/confusions` })).json<
      ConfusionPair[]
    >();
    expect(pairs).toHaveLength(1);
    expect(pairs[0]?.count).toBe(3);

    const none = await app.inject({
      method: "POST",
      url: `/api/workspaces/${wsId}/confusions`,
      payload: { objectId: deckId, itemId: mitosis?.id, given: "photosynthesis" },
    });
    expect(none.json()).toEqual({ match: null, count: 0, suggest: false });

    await app.inject({
      method: "POST",
      url: `/api/workspaces/${wsId}/confusions/dismiss`,
      payload: {
        a: { objectId: deckId, itemId: mitosis?.id },
        b: { objectId: deckId, itemId: meiosis?.id },
      },
    });
    expect((await app.inject({ url: `/api/workspaces/${wsId}/confusions` })).json()).toEqual([]);
  });
});

describe("Feynman mode", () => {
  it("grounds the check in matching sources and returns the checklist", async () => {
    ctx.sources.importText(wsId, {
      kind: "markdown",
      title: "Lecture 4",
      text: "# Mitosis\n\nMitosis produces two genetically identical daughter cells. Phases: prophase, metaphase, anaphase, telophase.\n\n# Unrelated\n\nThe Krebs cycle runs in mitochondria.",
    });
    reply =
      'Sure!\n```json\n{"covered":["Two identical cells"],"gaps":["The four phases"],"misconceptions":[{"claim":"Mitosis makes gametes","correction":"Meiosis makes gametes."}],"feedback":"Good start!"}\n```';
    const res = await app.inject({
      method: "POST",
      url: `/api/workspaces/${wsId}/feynman`,
      payload: {
        topic: "mitosis",
        explanation: "Mitosis splits a cell into two identical cells and makes gametes.",
      },
    });
    expect(res.statusCode).toBe(200);
    const r = res.json<FeynmanResult>();
    expect(r).toMatchObject({
      covered: ["Two identical cells"],
      gaps: ["The four phases"],
      feedback: "Good start!",
    });
    expect(r.misconceptions[0]?.correction).toBe("Meiosis makes gametes.");
    expect(r.sources).toContain("Lecture 4");
    expect(sent[0]?.text).toContain("prophase");
    expect(sent[0]?.text).toContain("<explanation>");
  });

  it("rejects too-short explanations and malformed replies", async () => {
    const short = await app.inject({
      method: "POST",
      url: `/api/workspaces/${wsId}/feynman`,
      payload: { topic: "x", explanation: "short" },
    });
    expect(short.statusCode).toBe(400);
    expect(() => parseFeynman("no json here")).toThrow(/checklist/);
    expect(parseFeynman('{"covered":"x","gaps":[1,"ok"]}')).toEqual({
      covered: [],
      gaps: ["ok"],
      misconceptions: [],
      feedback: "",
    });
  });
});
