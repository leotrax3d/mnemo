import type { PaletteResults } from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { createContext } from "./context.js";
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

const palette = async (q: string, wsId?: string) =>
  (
    await app.inject({
      url: `/api/palette?q=${encodeURIComponent(q)}${wsId ? `&workspaceId=${wsId}` : ""}`,
    })
  ).json<PaletteResults>();

describe("palette search", () => {
  it("finds objects, single items and source chunks", async () => {
    const ws = ctx.store.createWorkspace({ name: "Bio" });
    const other = ctx.store.createWorkspace({ name: "Other" });
    const deck = ctx.store.createObject(ws.id, createBody("deck"));
    ctx.store.createObject(other.id, createBody("deck"));
    ctx.sources.importText(ws.id, {
      title: "Cell notes",
      text: "# Organelles\n\nThe Golgi apparatus packages proteins.",
      kind: "markdown",
    });

    const res = await palette("golgi");
    expect(res.sources).toHaveLength(1);
    expect(res.sources[0]).toMatchObject({ workspaceId: ws.id, title: "Cell notes", chunk: 0 });
    expect(res.sources[0]?.snippet).toContain("**Golgi**");

    const first = (deck as { cards: { id: string; front: string }[] }).cards[0];
    const word = first?.front.split(/\W+/).find((w) => w.length > 5) ?? "";
    const items = (await palette(word, ws.id)).items;
    expect(items.some((i) => i.objectId === deck.id && i.itemId === first?.id)).toBe(true);
    expect(items.every((i) => i.workspaceId === ws.id)).toBe(true);
    expect((await palette(deck.title.split(" ")[0] ?? "")).objects.length).toBeGreaterThan(0);
  });

  it("updates the item index on edits and rebuilds the source index on start", async () => {
    const ws = ctx.store.createWorkspace({ name: "Bio" });
    const deck = ctx.store.createObject(ws.id, createBody("deck"));
    ctx.store.addItems(ws.id, deck.id, [
      { front: "Zygomorphic flowers?", back: "Mirror-symmetric" },
    ]);
    expect((await palette("zygomorphic")).items).toHaveLength(1);
    ctx.store.deleteObject(ws.id, deck.id);
    expect((await palette("zygomorphic")).items).toHaveLength(0);

    ctx.sources.importText(ws.id, {
      title: "Ribosomes",
      text: "Ribosomes translate mRNA.",
      kind: "text",
    });
    const again = await createContext({ dataRoot: ctx.dataRoot, watch: false });
    try {
      expect(again.sources.search("ribosomes")).toHaveLength(1);
    } finally {
      await again.close();
    }
  });

  it("rejects empty queries", async () => {
    expect((await app.inject({ url: "/api/palette?q=" })).statusCode).toBe(400);
  });
});
