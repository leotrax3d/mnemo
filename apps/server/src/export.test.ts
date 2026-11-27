import type { LearningObject, WorkspaceDto } from "@mnemo/core";
import { importApkg } from "@mnemo/ingest";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { createBody, testContext } from "./test-utils.js";

let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;

beforeEach(async () => {
  ctx = await testContext();
  app = buildApp({ ctx });
  await app.ready();
});
afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

async function setup() {
  const ws = (
    await app.inject({ method: "POST", url: "/api/workspaces", payload: { name: "Bio" } })
  ).json<WorkspaceDto>();
  const make = async (type: LearningObject["type"]) =>
    (
      await app.inject({
        method: "POST",
        url: `/api/workspaces/${ws.id}/objects`,
        payload: createBody(type),
      })
    ).json<LearningObject>();
  return {
    ws,
    deck: await make("deck"),
    sheet: await make("sheet"),
    anim: await make("animation"),
  };
}

describe("export routes", () => {
  it("exports a deck to .apkg with its review state, and a sheet to PDF", async () => {
    const { ws, deck, sheet } = await setup();
    if (deck.type !== "deck") throw new Error("fixture");
    const card = deck.cards[0];
    await app.inject({
      method: "POST",
      url: `/api/workspaces/${ws.id}/reviews`,
      payload: { objectId: deck.id, itemId: card?.id, direction: "fwd", grade: "good" },
    });
    const apkg = await app.inject({
      url: `/api/workspaces/${ws.id}/objects/${deck.id}/export?format=apkg`,
    });
    expect(apkg.statusCode).toBe(200);
    expect(apkg.headers["content-disposition"]).toContain(`.apkg"`);
    const back = importApkg(new Uint8Array(apkg.rawPayload));
    expect(back.decks[0]?.cards).toHaveLength(deck.cards.length);
    expect(back.scheduled).toBe(1);

    const pdf = await app.inject({
      url: `/api/workspaces/${ws.id}/objects/${sheet.id}/export?format=pdf`,
    });
    expect(pdf.statusCode).toBe(200);
    expect(pdf.headers["content-type"]).toBe("application/pdf");
    expect(pdf.rawPayload.subarray(0, 5).toString()).toBe("%PDF-");

    const all = await app.inject({ url: `/api/workspaces/${ws.id}/export.apkg` });
    expect(all.statusCode).toBe(200);
    expect(all.headers["content-disposition"]).toContain(`filename="Bio.apkg"`);
  });

  it("rejects formats an object can't take", async () => {
    const { ws, sheet, anim } = await setup();
    const a = await app.inject({
      url: `/api/workspaces/${ws.id}/objects/${sheet.id}/export?format=apkg`,
    });
    expect(a.statusCode).toBe(400);
    expect(a.json()).toEqual({ error: "format: only decks and vocab export to Anki, not sheet" });
    const b = await app.inject({
      url: `/api/workspaces/${ws.id}/objects/${anim.id}/export?format=pdf`,
    });
    expect(b.statusCode).toBe(400);
    const c = await app.inject({
      url: `/api/workspaces/${ws.id}/objects/${sheet.id}/export?format=docx`,
    });
    expect(c.statusCode).toBe(400);
  });
});
