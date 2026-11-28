import type { DueQueue, ImageOcclusion, WorkspaceDto } from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { imageSize, sniffImage } from "./storage/assets.js";
import { createBody, testContext } from "./test-utils.js";

const PNG = new Uint8Array(
  fs.readFileSync(
    path.join(
      path.dirname(fileURLToPath(import.meta.url)),
      "../../../packages/core/src/fixtures/assets/cell-demo.png",
    ),
  ),
);

let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;
let ws: WorkspaceDto;

beforeEach(async () => {
  ctx = await testContext();
  app = buildApp({ ctx });
  await app.ready();
  ws = ctx.store.createWorkspace({ name: "Bio" });
});
afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

const upload = (body: Uint8Array) =>
  app.inject({
    method: "POST",
    url: `/api/workspaces/${ws.id}/assets`,
    headers: { "content-type": "application/octet-stream" },
    payload: Buffer.from(body),
  });

describe("assets", () => {
  it("sniffs image types and reads PNG sizes", () => {
    expect(sniffImage(PNG)).toBe("png");
    expect(imageSize(PNG, "png")).toEqual({ width: 640, height: 400 });
    expect(sniffImage(new TextEncoder().encode("<svg onload=alert(1)>"))).toBeNull();
  });

  it("stores uploads under a generated name and serves them", async () => {
    const res = await upload(PNG);
    expect(res.statusCode).toBe(201);
    const info = res.json<{ asset: string; width: number; height: number }>();
    expect(info).toMatchObject({ width: 640, height: 400 });
    expect(info.asset).toMatch(/^[A-Za-z0-9_-]+\.png$/);
    const get = await app.inject({ url: `/api/workspaces/${ws.id}/assets/${info.asset}` });
    expect(get.statusCode).toBe(200);
    expect(get.headers["x-content-type-options"]).toBe("nosniff");
    expect(get.rawPayload.equals(Buffer.from(PNG))).toBe(true);
  });

  it("rejects non-images, traversal and unknown files", async () => {
    expect((await upload(new TextEncoder().encode("<html>"))).statusCode).toBe(400);
    for (const name of ["..%2Fworkspace.json", "x.svg", "missing.png"]) {
      const res = await app.inject({ url: `/api/workspaces/${ws.id}/assets/${name}` });
      expect(res.statusCode, name).toBeGreaterThanOrEqual(400);
    }
  });

  it("copies an image source into assets and refuses text sources", async () => {
    const img = ctx.sources.create(ws.id, {
      title: "Cell",
      kind: "image",
      markdown: "A cell diagram.",
      original: { name: "cell.png", bytes: PNG },
    });
    const ok = await app.inject({
      method: "POST",
      url: `/api/workspaces/${ws.id}/assets/from-source`,
      payload: { sourceId: img.id },
    });
    expect(ok.statusCode).toBe(201);
    const text = ctx.sources.importText(ws.id, { title: "T", text: "Hello", kind: "text" });
    const bad = await app.inject({
      method: "POST",
      url: `/api/workspaces/${ws.id}/assets/from-source`,
      payload: { sourceId: text.id },
    });
    expect(bad.statusCode).toBe(400);
  });

  it("reviews only confirmed occlusion masks and toggles the mode", async () => {
    const obj = ctx.store.createObject(ws.id, createBody("image_occlusion")) as ImageOcclusion;
    const due = await app.inject({ url: `/api/workspaces/${ws.id}/due?objectId=${obj.id}` });
    expect(due.json<DueQueue>().items.map((i) => i.itemId)).toEqual(["m1", "m2", "m3"]);
    const patched = await app.inject({
      method: "PATCH",
      url: `/api/workspaces/${ws.id}/objects/${obj.id}`,
      payload: { mode: "hide_all" },
    });
    expect(patched.json<ImageOcclusion>().mode).toBe("hide_all");
    const deck = ctx.store.createObject(ws.id, createBody("deck"));
    const bad = await app.inject({
      method: "PATCH",
      url: `/api/workspaces/${ws.id}/objects/${deck.id}`,
      payload: { mode: "hide_all" },
    });
    expect(bad.statusCode).toBe(400);
  });
});
