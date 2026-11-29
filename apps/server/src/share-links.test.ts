import { decodeMnemoArchive } from "@mnemo/export";
import type { FastifyInstance, InjectOptions } from "fastify";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { AuthService } from "./remote/auth.js";
import { RemoteStore } from "./remote/settings.js";
import { createBody, testClock, testContext } from "./test-utils.js";

const host = "mnemo.example";
const origin = `https://${host}`;
const bearer = "a".repeat(43);
const secure = { host, "x-forwarded-proto": "https", "x-forwarded-for": "192.0.2.30" };
let clock: ReturnType<typeof testClock>;
let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;
let staff: Record<string, string>;
let subjectId: string;
let objectId: string;
let manage: string;

beforeEach(async () => {
  clock = testClock();
  ctx = await testContext({ now: clock.now });
  const auth = new AuthService({
    db: ctx.db,
    store: new RemoteStore(ctx.dataRoot),
    now: clock.now,
  });
  const { token, session } = auth.createSession("Owner");
  staff = { ...secure, origin, cookie: `mnemo_session=${token}`, "x-mnemo-csrf": session.csrf };
  app = buildApp({ ctx, auth, remote: true, apiToken: bearer });
  subjectId = ctx.store.createWorkspace({ name: "Science" }).id;
  objectId = ctx.store.createObject(subjectId, {
    ...createBody("deck"),
    sourceRefs: [{ sourceId: "sourceA", page: 9 }],
  }).id;
  manage = `/api/subjects/${subjectId}/objects/${objectId}/share-links`;
});
afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

function create(headers: Record<string, string> = staff, minutes = 1) {
  return app.inject({
    method: "POST",
    url: manage,
    headers,
    payload: { expiresInMinutes: minutes },
  });
}
async function link() {
  const result = await create();
  expect(result.statusCode).toBe(201);
  const details = result.json<{ id: string; url: string; expiresAt: string }>();
  const url = new URL(details.url);
  expect(url.origin).toBe(origin);
  expect(url.pathname).toBe("/share");
  expect(url.search).toBe("");
  expect(url.hash).toMatch(/^#[A-Za-z0-9_-]{43}$/);
  return { ...details, token: url.hash.slice(1) };
}
function download(token: string, opts: InjectOptions = {}) {
  return app.inject({
    url: "/share/archive.mnemo",
    ...opts,
    headers: { ...secure, "x-mnemo-share-token": token, ...opts.headers },
  });
}

describe("remote HTTPS object share links", () => {
  it("requires an HTTPS browser session and valid CSRF to create", async () => {
    expect((await create(secure)).statusCode).toBe(401);
    const noCsrf = { origin, ...secure, cookie: staff.cookie ?? "" };
    expect((await create(noCsrf)).statusCode).toBe(403);
    expect((await create({ ...noCsrf, authorization: `Bearer ${bearer}` })).statusCode).toBe(403);
    expect((await create({ ...staff, "x-forwarded-proto": "http" })).statusCode).toBe(403);
    expect((await create({ ...staff, origin: "https://different.example" })).statusCode).toBe(403);
    expect((await create(staff, 1441)).statusCode).toBe(400);
  });

  it("serves a private snapshot anonymously at only the authorized origin", async () => {
    const item = await link();
    const landing = await app.inject({ url: "/share", headers: secure });
    expect(landing.statusCode).toBe(200);
    expect(landing.body).not.toContain(item.token);
    expect(landing.headers["content-security-policy"]).toContain("default-src 'none'");
    expect(landing.headers["referrer-policy"]).toBe("no-referrer");
    expect(landing.headers["cache-control"]).toContain("no-store");

    const downloaded = await download(item.token);
    expect(downloaded.statusCode).toBe(200);
    expect(downloaded.headers["content-disposition"]).toContain("attachment");
    expect(downloaded.headers["cache-control"]).toContain("no-store");
    const archive = decodeMnemoArchive(downloaded.rawPayload);
    expect(archive.objects).toHaveLength(1);
    expect(archive.objects[0]).toMatchObject({ id: objectId, sourceRefs: [] });
    expect(archive.sources).toEqual([]);
    expect(archive.assets).toEqual([]);
    expect(archive.manifest.citations).toEqual([{ objectId, title: "Source", page: 9 }]);

    const old = ctx.store.getObject(subjectId, objectId);
    ctx.store.replaceObject(subjectId, objectId, { ...old, title: "Private future edit" });
    expect(decodeMnemoArchive((await download(item.token)).rawPayload).objects[0]?.title).toBe(
      old.title,
    );
    expect(
      (await download(item.token, { headers: { host: "different.example" } })).statusCode,
    ).toBe(404);
    expect(
      (await download(item.token, { headers: { "x-forwarded-proto": "http" } })).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          url: "/api/subjects",
          headers: {
            ...secure,
            "x-mnemo-share-token": item.token,
          },
        })
      ).statusCode,
    ).toBe(401);
    expect((await download(item.token, { method: "POST" })).statusCode).toBe(404);
  });

  it("does not distinguish revoked, expired, or unknown opaque tokens", async () => {
    const expired = await link();
    clock.advance(60_000);
    const unavailable = await download(expired.token);
    expect(unavailable.statusCode).toBe(404);
    const active = await link();
    expect(
      (
        await app.inject({
          method: "DELETE",
          url: `${manage}/${active.id}`,
          headers: staff,
        })
      ).statusCode,
    ).toBe(204);
    const revoked = await download(active.token);
    const unknown = await download("z".repeat(43));
    expect(revoked.statusCode).toBe(404);
    expect(unknown.statusCode).toBe(404);
    expect(revoked.json()).toEqual(unavailable.json());
    expect(unknown.json()).toEqual(unavailable.json());
  });

  it("revokes links on deletion and when the application restarts", async () => {
    const old = await link();
    ctx.store.deleteObject(subjectId, objectId);
    expect((await download(old.token)).statusCode).toBe(404);
    ctx.store.createObject(subjectId, { ...createBody("deck"), id: objectId });
    expect((await download(old.token)).statusCode).toBe(404);
    const active = await link();
    await app.close();
    app = buildApp({ ctx, remote: true });
    expect((await download(active.token)).statusCode).toBe(404);
  });
});
