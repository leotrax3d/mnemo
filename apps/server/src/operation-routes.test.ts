import { toStableJson } from "@mnemo/core";
import Fastify, { type FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { installErrorHandler } from "./http.js";
import { registerOperationRoutes } from "./operation-routes.js";
import type { Store } from "./storage/store.js";
import { testClock, testContext } from "./test-utils.js";

describe("object history routes", () => {
  const clock = testClock();
  const id = "history-deck";
  let app: FastifyInstance;
  let ctx: Awaited<ReturnType<typeof testContext>>;
  let ws: string;
  let url: string;
  let file: string;

  beforeEach(async () => {
    ctx = await testContext({ now: clock.now });
    ws = ctx.store.createWorkspace({ name: "Study" }).id;
    url = "/subjects/" + ws + "/objects/" + id;
    file = path.join(ctx.store.workspaceDir(ws), "objects", id + ".json");
    app = Fastify();
    installErrorHandler(app);
    registerOperationRoutes(app, ctx.store);
    ctx.store.createObject(ws, {
      id,
      type: "deck",
      title: "Seed",
      cards: [{ id: "test-card", front: "Which topic?", back: "Plants." }],
    });
  });

  afterEach(async () => {
    await app.close();
    await ctx.cleanup();
  });

  const history = async () => {
    const response = await app.inject(url + "/history");
    expect(response.statusCode).toBe(200);
    return response.json<ReturnType<Store["objectHistory"]>>();
  };
  const replay = (action: "undo" | "redo", operationId: string, expectedRevision: string) =>
    app.inject({
      method: "POST",
      url: url + "/" + action,
      payload: { operationId, expectedRevision },
    });

  it("lists compact history and round-trips exact versioned document data", async () => {
    const creation = await history();
    expect(creation.exists).toBe(true);
    expect(creation.operations[0]).toMatchObject({
      author: "user",
      afterRevision: creation.revision,
      ts: expect.any(String),
    });
    expect(creation.operations[0]).not.toHaveProperty("patch");
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const before = toStableJson({ ...data, extension: { experimental: true } });
    fs.writeFileSync(file, before);
    clock.advance(1000);
    ctx.store.patchObject(ws, id, { title: "Updated" });
    const after = fs.readFileSync(file, "utf8");

    const updated = await history();
    const target = updated.operations[0];
    if (!target) throw new Error("missing update");
    const undone = await replay("undo", target.id, updated.revision);
    expect(undone.statusCode).toBe(200);
    expect(undone.json()).toMatchObject({ revision: target.beforeRevision, exists: true });
    expect(undone.json().operationId).not.toBe(target.id);
    expect(fs.readFileSync(file, "utf8")).toBe(before);
    expect(ctx.store.getObject(ws, id).title).toBe("Seed");

    const redone = await replay("redo", target.id, undone.json().revision);
    expect(redone.statusCode).toBe(200);
    expect(redone.json()).toMatchObject({ revision: target.afterRevision, exists: true });
    expect(redone.json().operationId).not.toBe(undone.json().operationId);
    expect(fs.readFileSync(file, "utf8")).toBe(after);
    expect((await history()).operations.slice(0, 2)).toMatchObject([
      { id: redone.json().operationId, replay: { action: "redo", operationId: target.id } },
      { id: undone.json().operationId, replay: { action: "undo", operationId: target.id } },
    ]);
  });

  it("restores a deleted object and its search entry via retained history", async () => {
    const initial = fs.readFileSync(file, "utf8");
    ctx.store.deleteObject(ws, id);
    expect(ctx.store.search("seed")).toEqual([]);
    const state = await history();
    expect(state.exists).toBe(false);
    const deletion = state.operations[0];
    if (!deletion) throw new Error("missing delete");
    const restored = await replay("undo", deletion.id, state.revision);
    expect(restored.statusCode).toBe(200);
    expect(restored.json()).toMatchObject({ exists: true, revision: deletion.beforeRevision });
    expect(fs.readFileSync(file, "utf8")).toBe(initial);
    expect(ctx.store.search("seed")).toMatchObject([{ objectId: id }]);
    const removed = await replay("redo", deletion.id, restored.json().revision);
    expect(removed.json()).toMatchObject({ exists: false });
    expect(ctx.store.search("seed")).toEqual([]);
    expect((await app.inject("/workspaces/" + ws + "/objects/" + id + "/history")).statusCode).toBe(
      200,
    );
  });

  it("refuses stale or directional conflicts without mutating the object or history", async () => {
    clock.advance(1000);
    ctx.store.patchObject(ws, id, { title: "First" });
    const first = await history();
    const update = first.operations[0];
    if (!update) throw new Error("missing update");
    const data = JSON.parse(fs.readFileSync(file, "utf8"));
    const external = toStableJson({ ...data, extension: "external edit" });
    fs.writeFileSync(file, external);
    const stale = await replay("undo", update.id, first.revision);
    expect(stale.statusCode).toBe(409);
    expect(stale.json().error).toMatch(/revision changed/);
    const current = await history();
    expect(current.revision).not.toBe(first.revision);
    const wrongState = await replay("undo", update.id, current.revision);
    expect(wrongState.statusCode).toBe(409);
    expect(fs.readFileSync(file, "utf8")).toBe(external);
    expect((await history()).operations).toEqual(first.operations);
    expect((await replay("undo", update.id, "invalid")).statusCode).toBe(400);
    expect((await app.inject("/subjects/" + ws + "/objects/missing/history")).statusCode).toBe(404);
  });
});
