import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { decodeMnemoArchive, encodeMnemoArchive } from "@mnemo/export";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { createBody, testContext } from "./test-utils.js";

const type = "application/vnd.mnemo+zip";
let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;

beforeEach(async () => {
  ctx = await testContext();
  app = buildApp({ ctx });
});

afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

describe("portable archive routes", () => {
  it("downloads a private archive by default and includes source data only by POST consent", async () => {
    const subject = ctx.store.createWorkspace({ name: "History" });
    const source = ctx.sources.create(subject.id, {
      title: "Study notes",
      kind: "pdf",
      markdown: "Private extracted source",
      original: { name: "Notes.pdf", bytes: Buffer.from("Private original") },
    });
    const object = ctx.store.createObject(subject.id, {
      ...createBody("deck"),
      title: "Éléments",
      sourceRefs: [{ sourceId: source.id, chunk: 0, page: 12 }],
    });
    const whole = `/api/subjects/${subject.id}/archive.mnemo`;
    const single = `/api/subjects/${subject.id}/objects/${object.id}/archive.mnemo`;
    const privateExport = await app.inject(single);
    expect(privateExport.statusCode).toBe(200);
    expect(privateExport.headers["content-type"]).toContain(type);
    expect(privateExport.headers["content-disposition"]).toContain(
      "filename*=UTF-8''%C3%89l%C3%A9ments.mnemo",
    );
    expect(privateExport.headers["cache-control"]).toBe("no-store");
    const archive = decodeMnemoArchive(privateExport.rawPayload);
    expect(archive.manifest.citations).toEqual([
      { objectId: object.id, title: "Study notes", page: 12 },
    ]);
    expect(archive.objects[0]?.sourceRefs).toEqual([]);
    expect(archive.sources).toEqual([]);
    expect((await app.inject(`${single}?includeSourceMaterial=true`)).statusCode).toBe(400);
    expect((await app.inject({ method: "POST", url: whole, payload: {} })).statusCode).toBe(400);

    const optedIn = await app.inject({
      method: "POST",
      url: whole,
      payload: { includeSourceMaterial: true },
    });
    expect(optedIn.statusCode).toBe(200);
    const withSources = decodeMnemoArchive(optedIn.rawPayload);
    expect(withSources.manifest).toMatchObject({ kind: "subject", sourceMaterialIncluded: true });
    expect(withSources.objects).toEqual([object]);
    expect(withSources.sources[0]?.markdown).toBe("Private extracted source");
    expect(Buffer.from(withSources.sources[0]?.original ?? []).toString()).toBe("Private original");
  });

  it("classifies imports without changing the destination", async () => {
    const subject = ctx.store.createWorkspace({ name: "Destination" });
    const create = (id: string) =>
      ctx.store.createObject(subject.id, {
        ...createBody("deck"),
        id,
        sourceRefs: [],
      });
    const same = create("same");
    const changed = create("changed");
    const input = encodeMnemoArchive({
      kind: "subject",
      title: "Incoming",
      objects: [same, { ...changed, title: "Another title" }, { ...same, id: "new" }],
    });
    const url = `/api/subjects/${subject.id}/archive/preview`;
    const response = await app.inject({
      method: "POST",
      url,
      headers: { "content-type": type },
      payload: Buffer.from(input),
    });
    expect(response.statusCode).toBe(200);
    expect(response.json()).toMatchObject({
      manifest: { title: "Incoming" },
      objects: [
        { id: "same", status: "identical" },
        { id: "changed", status: "conflict", existing: { title: changed.title, type: "deck" } },
        { id: "new", status: "new" },
      ],
    });
    expect(ctx.store.objects(subject.id)).toHaveLength(2);
    expect(ctx.store.getObject(subject.id, changed.id)).toEqual(changed);
    expect((await app.inject({ method: "POST", url, payload: { bad: "type" } })).statusCode).toBe(
      415,
    );
    const broken = await app.inject({
      method: "POST",
      url,
      headers: { "content-type": type },
      payload: Buffer.from("bad"),
    });
    expect(broken.statusCode).toBe(400);
    expect(broken.json()).toMatchObject({ error: expect.stringContaining("Invalid .mnemo ZIP") });
  });

  it("accepts larger archive bytes independently of the normal five MiB JSON limit", async () => {
    const subject = ctx.store.createWorkspace({ name: "Large incoming package" });
    const object = ctx.store.createObject(subject.id, {
      ...createBody("deck"),
      sourceRefs: [{ sourceId: "sourceA" }],
    });
    const payload = encodeMnemoArchive({
      kind: "object",
      title: "Large incoming package",
      objects: [object],
      includeSourceMaterial: true,
      sources: [
        {
          meta: {
            id: "sourceA",
            title: "Scanned notes",
            file: "Notes.pdf",
            kind: "pdf",
            createdAt: object.createdAt,
          },
          original: randomBytes(5 * 1024 * 1024 + 1024),
          markdown: "",
          chunks: [],
        },
      ],
    });
    expect(payload.length).toBeGreaterThan(5 * 1024 * 1024);
    const response = await app.inject({
      method: "POST",
      url: `/api/subjects/${subject.id}/archive/preview`,
      headers: { "content-type": "application/octet-stream" },
      payload: Buffer.from(payload),
    });
    expect(response.statusCode).toBe(200);
    expect(response.rawPayload.length).toBeLessThan(2000);
    expect(response.headers["cache-control"]).toBe("no-store");
  });

  it("protects archives with the normal remote authentication guard", async () => {
    const subject = ctx.store.createWorkspace({ name: "Protected" });
    const remote = buildApp({ ctx, remote: true });
    try {
      const response = await remote.inject({
        url: `/api/subjects/${subject.id}/archive.mnemo`,
        remoteAddress: "192.0.2.1",
        headers: { host: "mnemo.example" },
      });
      expect(response.statusCode).toBe(401);
    } finally {
      await remote.close();
    }
  });
});
