import type {
  ChangeEvent,
  DueQueue,
  ItemsResult,
  LearningObject,
  ObjectSummary,
  WorkspaceDto,
} from "@mnemo/core";
import type { FastifyInstance, InjectOptions } from "fastify";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { DEMO_WORKSPACE_NAME, seedDemo } from "./cli/seed.js";
import { readConfig, resolveListen, writeLocator } from "./config.js";
import { createBody, testContext, waitFor } from "./test-utils.js";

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

async function call<T = unknown>(opts: InjectOptions): Promise<{ status: number; body: T }> {
  const res = await app.inject(opts);
  return { status: res.statusCode, body: (res.body ? res.json() : undefined) as T };
}

async function workspace(name = "Bio"): Promise<WorkspaceDto> {
  return (await call<WorkspaceDto>({ method: "POST", url: "/api/workspaces", payload: { name } }))
    .body;
}

async function object(
  wsId: string,
  type: Parameters<typeof createBody>[0],
): Promise<LearningObject> {
  return (
    await call<LearningObject>({
      method: "POST",
      url: `/api/workspaces/${wsId}/objects`,
      payload: createBody(type),
    })
  ).body;
}

describe("GET /api/health", () => {
  it("reports ok", async () => {
    const res = await call({ method: "GET", url: "/api/health" });
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ok: true, name: "mnemo" });
  });
});

describe("readConfig", () => {
  it("binds to loopback on 4321 with a home data root by default", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-home-"));
    const cfg = readConfig({ MNEMO_HOME: home });
    expect(cfg).toMatchObject({ host: "127.0.0.1", port: 4321, dataRootFromEnv: false });
    expect(["Mnemo", "Mnemo Data"]).toContain(path.basename(cfg.dataRoot));
  });

  it("uses the data folder picked in setup (config.json in MNEMO_HOME)", () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-home-"));
    writeLocator(home, { dataDir: path.join(home, "picked") });
    expect(readConfig({ MNEMO_HOME: home }).dataRoot).toBe(path.join(home, "picked"));
    expect(readConfig({ MNEMO_HOME: home, MNEMO_DATA_DIR: "/tmp/x" }).dataRoot).toBe(
      path.resolve("/tmp/x"),
    );
  });

  it("honours overrides", () => {
    expect(
      readConfig({ MNEMO_HOST: "0.0.0.0", MNEMO_PORT: "5000", MNEMO_DATA_DIR: "/tmp/m" }),
    ).toEqual({
      host: "0.0.0.0",
      hostFromEnv: true,
      forceRemote: false,
      containerBackend: false,
      port: 5000,
      dataRoot: path.resolve("/tmp/m"),
      dataRootFromEnv: true,
      homeDir: path.join(os.homedir(), ".mnemo"),
    });
  });

  it("rejects direct LAN listeners and allows the authenticated private container backend", () => {
    const off = { enabled: false, host: "0.0.0.0" };
    const on = { enabled: true, host: "0.0.0.0" };
    expect(resolveListen(readConfig({}), off)).toEqual({ host: "127.0.0.1", remote: false });
    expect(() => resolveListen(readConfig({}), on)).toThrow("Direct LAN HTTP is unavailable");
    expect(resolveListen(readConfig({ MNEMO_HOST: "127.0.0.1" }), on)).toEqual({
      host: "127.0.0.1",
      remote: false,
    });
    expect(resolveListen(readConfig({ MNEMO_REMOTE: "1" }), off)).toEqual({
      host: "127.0.0.1",
      remote: true,
    });
    expect(() => resolveListen(readConfig({ MNEMO_HOST: "0.0.0.0" }), off)).toThrow(
      "Direct LAN HTTP is unavailable",
    );
    expect(
      resolveListen(readConfig({ MNEMO_HOST: "0.0.0.0", MNEMO_PROXY_BACKEND: "container" }), off),
    ).toEqual({
      host: "0.0.0.0",
      remote: true,
    });
  });

  it("rejects invalid ports", () => {
    expect(() => readConfig({ MNEMO_PORT: "abc" })).toThrow(/MNEMO_PORT/);
    expect(() => readConfig({ MNEMO_PORT: "70000" })).toThrow(/MNEMO_PORT/);
  });
});

describe("security", () => {
  it("rejects non-loopback Host headers (DNS rebinding)", async () => {
    const res = await call({
      method: "GET",
      url: "/api/workspaces",
      headers: { host: "evil.example:4321" },
    });
    expect(res).toEqual({ status: 403, body: { error: "forbidden host" } });
  });

  it("rejects cross-site Origins", async () => {
    for (const origin of ["https://evil.example", "null"]) {
      const res = await call({
        method: "POST",
        url: "/api/workspaces",
        headers: { origin },
        payload: { name: "x" },
      });
      expect(res.status).toBe(403);
    }
    const ok = await call({
      method: "GET",
      url: "/api/workspaces",
      headers: { origin: "http://localhost:5173" },
    });
    expect(ok.status).toBe(200);
  });

  it("returns one-line JSON errors for unknown routes and bad JSON", async () => {
    expect(await call({ method: "GET", url: "/api/nope" })).toEqual({
      status: 404,
      body: { error: "route GET /api/nope not found" },
    });
    const bad = await call({
      method: "POST",
      url: "/api/workspaces",
      headers: { "content-type": "application/json" },
      payload: "{",
    });
    expect(bad.status).toBe(400);
  });

  it("rejects traversal in route params", async () => {
    const ws = await workspace();
    const res = await call({
      method: "GET",
      url: `/api/workspaces/${ws.id}/objects/..%2F..%2Fmnemo.db`,
    });
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toMatch(/^id:/);
  });
});

describe("workspaces", () => {
  it("CRUD", async () => {
    expect((await call({ method: "GET", url: "/api/workspaces" })).body).toEqual([]);

    const created = await call<WorkspaceDto>({
      method: "POST",
      url: "/api/workspaces",
      payload: { name: "Bio", color: "teal" },
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ name: "Bio", color: "teal", slug: "bio" });
    const id = created.body.id;

    expect((await call({ method: "GET", url: `/api/workspaces/${id}` })).body).toEqual(
      created.body,
    );
    expect((await call({ method: "GET", url: "/api/workspaces" })).body).toEqual([created.body]);

    const patched = await call({
      method: "PATCH",
      url: `/api/workspaces/${id}`,
      payload: { name: "Biology" },
    });
    expect(patched.body).toMatchObject({ name: "Biology", slug: "bio", color: "teal" });

    expect((await call({ method: "DELETE", url: `/api/workspaces/${id}` })).body).toEqual({
      ok: true,
    });
    expect((await call({ method: "GET", url: `/api/workspaces/${id}` })).status).toBe(404);
  });

  it("validates bodies", async () => {
    expect(await call({ method: "POST", url: "/api/workspaces", payload: { name: "" } })).toEqual({
      status: 400,
      body: { error: "name: empty" },
    });
    const res = await call({
      method: "POST",
      url: "/api/workspaces",
      payload: { name: "x", color: "#fff" },
    });
    expect(res.status).toBe(400);
    expect((res.body as { error: string }).error).toMatch(/^color:/);
    const extra = await call({
      method: "POST",
      url: "/api/workspaces",
      payload: { name: "x", admin: true },
    });
    expect(extra.status).toBe(400);
  });
});

describe("objects", () => {
  it("CRUD", async () => {
    const ws = await workspace();
    const base = `/api/workspaces/${ws.id}/objects`;

    const created = await call<LearningObject>({
      method: "POST",
      url: base,
      payload: createBody("quiz"),
    });
    expect(created.status).toBe(201);
    const id = created.body.id;

    const list = await call<ObjectSummary[]>({ method: "GET", url: base });
    expect(list.body).toEqual([
      {
        id,
        type: "quiz",
        title: "Cells quiz",
        tags: [],
        itemCount: 4,
        updatedAt: created.body.updatedAt,
        quality: expect.any(Number),
      },
    ]);
    await object(ws.id, "deck");
    expect(
      (await call<ObjectSummary[]>({ method: "GET", url: `${base}?type=deck` })).body.map(
        (o) => o.type,
      ),
    ).toEqual(["deck"]);
    expect((await call({ method: "GET", url: `${base}?type=html` })).status).toBe(400);

    expect((await call({ method: "GET", url: `${base}/${id}` })).body).toEqual(created.body);

    const replaced = await call<LearningObject>({
      method: "PUT",
      url: `${base}/${id}`,
      payload: { type: "quiz", title: "New quiz", questions: [] },
    });
    expect(replaced.body).toMatchObject({
      id,
      title: "New quiz",
      questions: [],
      createdAt: created.body.createdAt,
    });

    const patched = await call<LearningObject>({
      method: "PATCH",
      url: `${base}/${id}`,
      payload: { tags: ["exam"] },
    });
    expect(patched.body).toMatchObject({ title: "New quiz", tags: ["exam"] });
    expect((await call({ method: "PATCH", url: `${base}/${id}`, payload: {} })).status).toBe(400);

    expect((await call({ method: "DELETE", url: `${base}/${id}` })).body).toEqual({ ok: true });
    expect((await call({ method: "GET", url: `${base}/${id}` })).status).toBe(404);
    expect((await call({ method: "DELETE", url: `${base}/${id}` })).status).toBe(404);
  });

  it("returns fixable one-line validation errors", async () => {
    const ws = await workspace();
    const res = await call({
      method: "POST",
      url: `/api/workspaces/${ws.id}/objects`,
      payload: {
        type: "deck",
        title: "D",
        cards: [
          { front: "Q", back: "A" },
          { front: "", back: "B" },
        ],
      },
    });
    expect(res).toEqual({ status: 400, body: { error: "cards[1].front: empty" } });
    const unknown = await call({
      method: "POST",
      url: `/api/workspaces/${ws.id}/objects`,
      payload: { type: "essay" },
    });
    expect((unknown.body as { error: string }).error).toMatch(/^type:/);
  });

  it("rejects duplicate ids with 409 and unknown workspaces with 404", async () => {
    const ws = await workspace();
    const body = { ...createBody("sheet"), id: "fixedId001" };
    expect(
      (await call({ method: "POST", url: `/api/workspaces/${ws.id}/objects`, payload: body }))
        .status,
    ).toBe(201);
    expect(
      (await call({ method: "POST", url: `/api/workspaces/${ws.id}/objects`, payload: body }))
        .status,
    ).toBe(409);
    expect((await call({ method: "GET", url: "/api/workspaces/nope/objects" })).status).toBe(404);
  });
});

describe("item patches", () => {
  it("adds, updates and removes items", async () => {
    const ws = await workspace();
    const deck = await object(ws.id, "deck");
    const url = `/api/workspaces/${ws.id}/objects/${deck.id}/items`;

    const added = await call<ItemsResult>({
      method: "POST",
      url,
      payload: { items: [{ front: "New?", back: "Yes" }] },
    });
    expect(added.body).toMatchObject({ ok: true, id: deck.id, count: 5 });
    const newId = added.body.ids[0];

    const updated = await call<ItemsResult>({
      method: "PATCH",
      url,
      payload: { items: [{ id: newId, back: "Still yes" }] },
    });
    expect(updated.body).toMatchObject({ ok: true, count: 5, ids: [newId] });

    const removed = await call<ItemsResult>({
      method: "POST",
      url: `${url}/remove`,
      payload: { ids: ["c1", newId] },
    });
    expect(removed.body).toMatchObject({ ok: true, count: 3 });

    const final = (
      await call<LearningObject>({
        method: "GET",
        url: `/api/workspaces/${ws.id}/objects/${deck.id}`,
      })
    ).body;
    if (final.type !== "deck") throw new Error("type");
    expect(final.cards.map((c) => c.id)).toEqual(["c2", "c3", "c4"]);
  });

  it("patches mind-map nodes", async () => {
    const ws = await workspace();
    const mm = await object(ws.id, "mindmap");
    const url = `/api/workspaces/${ws.id}/objects/${mm.id}/items`;
    const added = await call<ItemsResult>({
      method: "POST",
      url,
      payload: { items: [{ parentId: "n1", label: "Photosystem II" }] },
    });
    expect(added.body.count).toBe(7);
    expect(
      (
        await call({
          method: "PATCH",
          url,
          payload: { items: [{ id: "n2", label: "Dark reactions" }] },
        })
      ).status,
    ).toBe(200);
    expect(
      (await call<ItemsResult>({ method: "POST", url: `${url}/remove`, payload: { ids: ["n2"] } }))
        .body.count,
    ).toBe(5);
  });

  it("errors on bad patches", async () => {
    const ws = await workspace();
    const deck = await object(ws.id, "deck");
    const url = `/api/workspaces/${ws.id}/objects/${deck.id}/items`;
    expect(await call({ method: "POST", url, payload: { items: [] } })).toEqual({
      status: 400,
      body: { error: "items: empty" },
    });
    expect(
      (await call({ method: "PATCH", url, payload: { items: [{ id: "zz", front: "x" }] } })).status,
    ).toBe(404);
    expect(
      (await call({ method: "POST", url: `${url}/remove`, payload: { ids: ["zz"] } })).status,
    ).toBe(404);
    const bad = await call({ method: "PATCH", url, payload: { items: [{ id: "c1", front: "" }] } });
    expect(bad).toEqual({ status: 400, body: { error: "items[0].front: empty" } });
  });
});

describe("reviews, due queue and stats", () => {
  it("reviews a card and reflects it in due and stats", async () => {
    const ws = await workspace();
    const deck = await object(ws.id, "deck");
    const due = await call<DueQueue>({
      method: "GET",
      url: `/api/workspaces/${ws.id}/due?newLimit=10`,
    });
    expect(due.body).toMatchObject({ dueCount: 0, newCount: 5 });

    const first = due.body.items[0];
    if (!first) throw new Error("empty queue");
    const review = await call({
      method: "POST",
      url: `/api/workspaces/${ws.id}/reviews`,
      payload: {
        objectId: first.objectId,
        itemId: first.itemId,
        direction: first.direction,
        grade: "good",
        durationMs: 2500,
      },
    });
    expect(review.status).toBe(200);
    expect(review.body).toMatchObject({
      state: { reps: 1 },
      preview: { again: expect.any(String) },
    });

    const after = await call<DueQueue>({
      method: "GET",
      url: `/api/workspaces/${ws.id}/due?newLimit=10&objectId=${deck.id}`,
    });
    expect(after.body.newCount).toBe(4);

    const srs = await call<unknown[]>({
      method: "GET",
      url: `/api/workspaces/${ws.id}/objects/${deck.id}/srs`,
    });
    expect(srs.body).toEqual([
      {
        itemId: first.itemId,
        direction: first.direction,
        due: expect.any(String),
        phase: expect.any(String),
      },
    ]);

    const stats = await call<{ totals: { reviews: number }; daily: unknown[] }>({
      method: "GET",
      url: `/api/workspaces/${ws.id}/stats?days=14`,
    });
    expect(stats.body.totals.reviews).toBe(1);
    expect(stats.body.daily).toHaveLength(14);
  });

  it("validates review bodies and queries", async () => {
    const ws = await workspace();
    const deck = await object(ws.id, "deck");
    const bad = await call({
      method: "POST",
      url: `/api/workspaces/${ws.id}/reviews`,
      payload: { objectId: deck.id, itemId: "c1", grade: "perfect" },
    });
    expect(bad.status).toBe(400);
    expect((bad.body as { error: string }).error).toMatch(/^grade:/);
    expect(
      (await call({ method: "GET", url: `/api/workspaces/${ws.id}/due?limit=0` })).status,
    ).toBe(400);
    expect(
      (await call({ method: "GET", url: `/api/workspaces/${ws.id}/stats?days=9999` })).status,
    ).toBe(400);
    expect((await call({ method: "GET", url: "/api/due?limit=0" })).status).toBe(400);
    expect((await call({ method: "GET", url: "/api/stats/overview?x=1" })).status).toBe(400);
  });

  it("serves the global due queue and the stats overview", async () => {
    const a = await workspace("A");
    const b = await workspace("B");
    await object(a.id, "deck");
    await object(b.id, "vocab");
    const due = await call<{ items: { workspaceId: string }[]; newCount: number }>({
      method: "GET",
      url: "/api/due?newLimit=3",
    });
    expect(due.status).toBe(200);
    expect(due.body.newCount).toBe(6);
    expect(new Set(due.body.items.map((i) => i.workspaceId))).toEqual(new Set([a.id, b.id]));

    const o = await call<{ heatmap: unknown[]; workspaces: { id: string; newCount: number }[] }>({
      method: "GET",
      url: "/api/stats/overview",
    });
    expect(o.status).toBe(200);
    expect(o.body.heatmap).toHaveLength(84);
    expect(o.body.workspaces.map((w) => w.id).sort()).toEqual([a.id, b.id].sort());
  });
});

describe("search", () => {
  it("searches one workspace or all", async () => {
    const a = await workspace("A");
    const b = await workspace("B");
    await object(a.id, "deck");
    await object(b.id, "deck");
    expect(
      (await call<unknown[]>({ method: "GET", url: `/api/workspaces/${a.id}/search?q=ribosome` }))
        .body,
    ).toHaveLength(1);
    expect(
      (await call<unknown[]>({ method: "GET", url: "/api/search?q=ribosome" })).body,
    ).toHaveLength(2);
    expect((await call({ method: "GET", url: "/api/search?q=" })).status).toBe(400);
  });
});

describe("WebSocket /api/events", () => {
  it("pushes change events", async () => {
    const ws = await app.injectWS("/api/events", { headers: { host: "127.0.0.1:4321" } });
    const received: ChangeEvent[] = [];
    ws.on("message", (data: Buffer) => received.push(JSON.parse(data.toString()) as ChangeEvent));
    const created = await workspace("Live");
    await object(created.id, "sheet");
    await waitFor(() => received.length >= 2);
    expect(received.map((e) => e.kind)).toEqual(["workspace.created", "object.created"]);
    expect(received[0]).toMatchObject({ workspaceId: created.id, origin: "api" });
    ws.terminate();
  });

  it("refuses cross-site pages", async () => {
    await expect(
      app.injectWS("/api/events", {
        headers: { host: "localhost:4321", origin: "https://evil.example" },
      }),
    ).rejects.toThrow(/403/);
  });
});

describe("seed demo", () => {
  it("creates a workspace with every object type and some review history", async () => {
    const ws = seedDemo(ctx);
    expect(ws.name).toBe(DEMO_WORKSPACE_NAME);
    const types = (
      await call<ObjectSummary[]>({ method: "GET", url: `/api/workspaces/${ws.id}/objects` })
    ).body
      .map((o) => o.type)
      .sort();
    expect(types).toEqual([
      "animation",
      "deck",
      "image_occlusion",
      "math_generator",
      "mindmap",
      "quiz",
      "sheet",
      "vocab",
    ]);
    expect(ctx.reviews.stats(ws.id, 1).totals.reviews).toBe(3);
    // The occlusion's image is copied into the workspace and served.
    const img = await app.inject({
      method: "GET",
      url: `/api/workspaces/${ws.id}/assets/cell-demo.png`,
    });
    expect(img.statusCode).toBe(200);
    expect(img.headers["content-type"]).toBe("image/png");
  });
});
