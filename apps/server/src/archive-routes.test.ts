import { randomBytes } from "node:crypto";
import type { FastifyInstance } from "fastify";
import { decodeMnemoArchive, encodeMnemoArchive } from "@mnemo/export";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { ARCHIVE_IMPORT_HEADER_BYTES, ARCHIVE_IMPORT_TYPE } from "./archive-import.js";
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

type Preview = {
  archiveDigest: string;
  canApply: boolean;
  objects: { id: string; revision: string | null }[];
};
async function preview(subject: string, zip: Uint8Array): Promise<Preview> {
  const result = await app.inject({
    method: "POST",
    url: `/api/subjects/${subject}/archive/preview`,
    headers: { "content-type": type },
    payload: Buffer.from(zip),
  });
  expect(result.statusCode).toBe(200);
  return result.json<Preview>();
}

function envelope(zip: Uint8Array, header: unknown): Buffer {
  const bytes = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(bytes.length);
  return Buffer.concat([length, bytes, zip]);
}

function apply(subject: string, payload: Buffer) {
  return app.inject({
    method: "POST",
    url: `/api/subjects/${subject}/archive/import`,
    headers: { "content-type": ARCHIVE_IMPORT_TYPE },
    payload,
  });
}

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

describe("archive import execution", () => {
  const create = (subject: string, id: string, title = id) =>
    ctx.store.createObject(subject, { ...createBody("deck"), id, title, sourceRefs: [] });

  it("applies explicit choices and retains stable IDs across retries", async () => {
    const target = ctx.store.createWorkspace({ name: "Destination" });
    const left = create(target.id, "existing", "Original");
    const right = create(target.id, "replace", "Before");
    const skipped = create(target.id, "skip", "Keep");
    const zip = encodeMnemoArchive({
      title: "Incoming",
      kind: "subject",
      objects: [
        { ...left, title: "Duplicate content" },
        { ...right, title: "Replacement" },
        { ...skipped, title: "Do not import" },
        { ...left, id: "new-one", title: "New" },
      ],
    });
    const plan = await preview(target.id, zip);
    const actions: Record<string, string> = {
      existing: "duplicate",
      replace: "replace",
      skip: "skip",
    };
    const request = envelope(zip, {
      archiveDigest: plan.archiveDigest,
      choices: plan.objects.map(({ id, revision }) => ({ id, revision, action: actions[id] })),
    });
    const first = await apply(target.id, request);
    expect(first.statusCode).toBe(200);
    type Applied = { objects: { sourceId: string; id: string; status: string }[] };
    const original = first.json<Applied>().objects;
    expect(original.map(({ status }) => status)).toEqual([
      "duplicated",
      "replaced",
      "skipped",
      "created",
    ]);
    const copy = original[0]?.id;
    expect(copy).toMatch(/^imp-[a-f0-9]{32}$/);
    expect(ctx.store.getObject(target.id, copy ?? "").title).toBe("Duplicate content");
    expect(ctx.store.getObject(target.id, left.id)).toEqual(left);
    expect(ctx.store.getObject(target.id, right.id).title).toBe("Replacement");
    expect(ctx.store.getObject(target.id, skipped.id)).toEqual(skipped);

    const retry = await apply(target.id, request);
    expect(retry.statusCode).toBe(200);
    const applied = retry.json<Applied>().objects;
    expect(applied.map(({ id }) => id)).toEqual(original.map(({ id }) => id));
    expect(applied.map(({ status }) => status)).toEqual([
      "identical",
      "identical",
      "skipped",
      "identical",
    ]);
    expect(ctx.store.objects(target.id)).toHaveLength(5);
  });

  it("validates all choices, bound bytes, and stale conflicts before the first write", async () => {
    const target = ctx.store.createWorkspace({ name: "Destination" });
    const current = create(target.id, "existing", "Before");
    const zip = encodeMnemoArchive({
      title: "Incoming",
      kind: "subject",
      objects: [
        { ...current, id: "new-one" },
        { ...current, title: "Proposed" },
      ],
    });
    const plan = await preview(target.id, zip);
    const choices = plan.objects.map(({ id, revision }) => ({
      id,
      revision,
      ...(id === current.id ? { action: "replace" } : {}),
    }));
    expect(
      (await apply(target.id, envelope(zip, { archiveDigest: "0".repeat(64), choices })))
        .statusCode,
    ).toBe(409);
    expect(
      (
        await apply(
          target.id,
          envelope(zip, { archiveDigest: plan.archiveDigest, choices: choices.slice(0, 1) }),
        )
      ).statusCode,
    ).toBe(400);
    const oversize = Buffer.alloc(4);
    oversize.writeUInt32BE(ARCHIVE_IMPORT_HEADER_BYTES + 1);
    expect((await apply(target.id, oversize)).statusCode).toBe(400);

    ctx.store.replaceObject(target.id, current.id, {
      ...current,
      title: "User edit after preview",
    });
    const result = await apply(
      target.id,
      envelope(zip, { archiveDigest: plan.archiveDigest, choices }),
    );
    expect(result.statusCode).toBe(409);
    expect(ctx.store.objects(target.id)).toHaveLength(1);
    expect(ctx.store.getObject(target.id, current.id).title).toBe("User edit after preview");
  });

  it("retries a partially completed import without creating objects twice", async () => {
    const source = ctx.store.createWorkspace({ name: "Source" });
    const target = ctx.store.createWorkspace({ name: "Destination" });
    const zip = encodeMnemoArchive({
      title: "Incoming",
      kind: "subject",
      objects: [create(source.id, "one"), create(source.id, "two")],
    });
    const plan = await preview(target.id, zip);
    const request = envelope(zip, {
      archiveDigest: plan.archiveDigest,
      choices: plan.objects.map(({ id, revision }) => ({ id, revision })),
    });
    const createObject = ctx.store.createObject.bind(ctx.store);
    const mock = vi
      .spyOn(ctx.store, "createObject")
      .mockImplementationOnce(createObject)
      .mockImplementationOnce(() => {
        throw new Error("simulated storage failure");
      });
    try {
      expect((await apply(target.id, request)).statusCode).toBe(500);
      expect(ctx.store.objects(target.id).map(({ id }) => id)).toEqual(["one"]);
    } finally {
      mock.mockRestore();
    }
    expect((await apply(target.id, request)).statusCode).toBe(200);
    expect(
      ctx.store
        .objects(target.id)
        .map(({ id }) => id)
        .sort(),
    ).toEqual(["one", "two"]);
  });

  it("previews but declines archives carrying linked source material", async () => {
    const source = ctx.store.createWorkspace({ name: "Source" });
    const subject = ctx.store.createWorkspace({ name: "Destination" });
    const object = create(source.id, "with-source");
    const zip = encodeMnemoArchive({
      title: "Incoming",
      kind: "object",
      objects: [{ ...object, sourceRefs: [{ sourceId: "notes" }] }],
      includeSourceMaterial: true,
      sources: [
        {
          meta: { id: "notes", title: "Source notes", kind: "text", createdAt: object.createdAt },
          chunks: [],
          markdown: "private",
        },
      ],
    });
    const plan = await preview(subject.id, zip);
    expect(plan.canApply).toBe(false);
    const result = await apply(
      subject.id,
      envelope(zip, {
        archiveDigest: plan.archiveDigest,
        choices: [{ id: object.id, revision: null }],
      }),
    );
    expect(result.statusCode).toBe(400);
    expect(result.json()).toMatchObject({
      error: expect.stringContaining("without bundled sources or images"),
    });
    expect(ctx.store.objects(subject.id)).toEqual([]);
  });
});
