import fs from "node:fs";
import path from "node:path";
import { decodeMnemoArchive } from "@mnemo/export";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { AuthService } from "./remote/auth.js";
import { RemoteStore } from "./remote/settings.js";
import { tempDir, testClock, testContext } from "./test-utils.js";

const host = "mnemo.example";
const origin = `https://${host}`;
const secure = { host, "x-forwarded-proto": "https", "x-forwarded-for": "192.0.2.30" };
const object = {
  id: "7d52d352-fda3-4143-9d73-d7fa4c49ee04",
  type: "timeline",
  version: "1.0.0",
  title: "Roman history",
  data: { text: "Opaque learning material" },
};
const consent = { includeSourceMaterial: true } as const;
let clock: ReturnType<typeof testClock>;
let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;
let staff: Record<string, string>;
let subjectId: string;
let manage: string;

beforeEach(async () => {
  const root = tempDir();
  const directory = path.join(root, "plugins", "timeline");
  fs.mkdirSync(path.join(directory, "dist"), { recursive: true });
  fs.writeFileSync(
    path.join(directory, "mnemo.plugin.json"),
    JSON.stringify({
      name: object.type,
      version: object.version,
      mnemoApi: "1.0.0",
      permissions: [],
    }),
  );
  fs.writeFileSync(
    path.join(directory, "dist", "plugin.cjs"),
    `module.exports.default = {
      tools: {},
      renderer: ({ object }) => object.data.text,
      schema: { safeParse(data) {
        return typeof data?.text === "string"
          ? { success: true, data }
          : { success: false, error: { message: "Invalid text" } };
      } },
    };`,
  );
  clock = testClock();
  ctx = await testContext({ dataRoot: root, now: clock.now });
  const auth = new AuthService({
    db: ctx.db,
    store: new RemoteStore(ctx.dataRoot),
    now: clock.now,
  });
  const { token, session } = auth.createSession("Owner");
  staff = { ...secure, origin, cookie: `mnemo_session=${token}`, "x-mnemo-csrf": session.csrf };
  app = buildApp({ ctx, auth, remote: true, apiToken: "a".repeat(43) });
  subjectId = ctx.store.createWorkspace({ name: "History" }).id;
  ctx.plugins.insertArchiveObject(subjectId, object);
  ctx.db
    .prepare("INSERT INTO plugin_reviews VALUES (?, ?, ?, ?, ?)")
    .run(subjectId, object.type, object.id, "review-marker", "{}");
  manage = `/api/subjects/${subjectId}/plugins/${object.type}/objects/${object.id}/share-links`;
});
afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

const create = (payload: unknown, headers: Record<string, string> = staff) =>
  app.inject({ method: "POST", url: manage, headers, payload: payload as object });
const download = (token: string) =>
  app.inject({
    url: "/share/archive.mnemo",
    headers: { ...secure, "x-mnemo-share-token": token },
  });
async function link() {
  const response = await create({ ...consent, expiresInMinutes: 1 });
  expect(response.statusCode, response.body).toBe(201);
  const details = response.json<{ id: string; url: string }>();
  return { ...details, token: new URL(details.url).hash.slice(1) };
}

describe("plugin object share links", () => {
  it("requires consent and an authenticated remote HTTPS session", async () => {
    expect((await create({ expiresInMinutes: 1 })).statusCode).toBe(400);
    expect((await create({ ...consent, extra: true })).statusCode).toBe(400);
    expect((await create(consent, secure)).statusCode).toBe(401);
    expect((await create(consent, { ...staff, origin: "https://other.example" })).statusCode).toBe(
      403,
    );
    const missing = manage.replace(object.id, "00000000-0000-4000-8000-000000000000");
    const response = await app.inject({
      method: "POST",
      url: missing,
      headers: staff,
      payload: consent,
    });
    expect(response.statusCode).toBe(404);
  });

  it("serves a read-only data snapshot without plugin files or review history", async () => {
    const item = await link();
    const response = await download(item.token);
    expect(response.statusCode).toBe(200);
    const archive = decodeMnemoArchive(response.rawPayload);
    expect(archive.objects).toEqual([]);
    expect(archive.pluginObjects).toEqual([object]);
    const raw = response.rawPayload.toString("latin1");
    expect(raw).not.toContain("review-marker");
    expect(raw).not.toContain("plugin.cjs");
  });

  it("expires, revokes and stops serving deleted plugin objects", async () => {
    const expiring = await link();
    clock.advance(60_000);
    expect((await download(expiring.token)).statusCode).toBe(404);

    const revoked = await link();
    const del = await app.inject({
      method: "DELETE",
      url: `${manage}/${revoked.id}`,
      headers: staff,
    });
    expect(del.statusCode).toBe(204);
    expect((await download(revoked.token)).statusCode).toBe(404);

    const deleted = await link();
    ctx.db
      .prepare("DELETE FROM plugin_objects WHERE workspace_id = ? AND id = ?")
      .run(subjectId, object.id);
    expect((await download(deleted.token)).statusCode).toBe(404);
  });
});
