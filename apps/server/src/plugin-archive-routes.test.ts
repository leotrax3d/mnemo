import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { decodeMnemoArchive, encodeMnemoArchive } from "@mnemo/export";
import type { FastifyInstance } from "fastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { ARCHIVE_IMPORT_TYPE } from "./archive-import.js";
import { ARCHIVE_TYPE } from "./archive-routes.js";
import { createBody, tempDir, testContext } from "./test-utils.js";

const object = {
  id: "7d52d352-fda3-4143-9d73-d7fa4c49ee04",
  type: "@mnemo/fixture",
  version: "1.0.0",
  title: "Timeline",
  data: { text: "Opaque learning material" },
};
const consent = { includeSourceMaterial: true } as const;
let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;

beforeEach(async () => {
  const root = tempDir();
  const directory = path.join(root, "plugins", "fixture");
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
          ? { success: true, data: { text: data.text.trim() } }
          : { success: false, error: { message: "Invalid text" } };
      } },
    };`,
  );
  ctx = await testContext({ dataRoot: root });
  app = buildApp({ ctx });
});

afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

function archive(input: Omit<typeof object, "data"> & { data: unknown } = object) {
  return Buffer.from(
    encodeMnemoArchive({
      kind: "object",
      title: input.title,
      objects: [],
      pluginObjects: [input],
      ...consent,
    }),
  );
}

function preview(subject: string, bytes: Buffer, include = true) {
  const query = include ? "?includeSourceMaterial=true" : "";
  return app.inject({
    method: "POST",
    url: `/api/subjects/${subject}/plugin-archive/preview${query}`,
    headers: { "content-type": ARCHIVE_TYPE },
    payload: bytes,
  });
}

function apply(subject: string, bytes: Buffer, header: unknown) {
  const encodedHeader = Buffer.from(JSON.stringify(header));
  const length = Buffer.alloc(4);
  length.writeUInt32BE(encodedHeader.length);
  return app.inject({
    method: "POST",
    url: `/api/subjects/${subject}/plugin-archive/import`,
    headers: { "content-type": ARCHIVE_IMPORT_TYPE },
    payload: Buffer.concat([length, encodedHeader, bytes]),
  });
}

type Preview = {
  archiveDigest: string;
  objects: [{ id: string; revision: string | null; status: string }];
};

describe("plugin object archive routes", () => {
  it("round-trips installed plugin data with consent and emits a single change on retry", async () => {
    const origin = ctx.store.createWorkspace({ name: "Origin" }).id;
    const destination = ctx.store.createWorkspace({ name: "Destination" }).id;
    ctx.plugins.insertArchiveObject(origin, object);
    ctx.db
      .prepare("INSERT INTO plugin_reviews VALUES (?, ?, ?, ?, ?)")
      .run(origin, object.type, object.id, "item", "{}");
    const path = `/api/subjects/${origin}/plugins/${encodeURIComponent(object.type)}/objects/${object.id}/archive.mnemo`;
    expect((await app.inject(path)).statusCode).toBe(404);
    expect((await app.inject({ method: "POST", url: path, payload: {} })).statusCode).toBe(400);
    const exported = await app.inject({ method: "POST", url: path, payload: consent });
    expect(exported.statusCode, exported.body).toBe(200);
    expect(exported.headers["cache-control"]).toBe("no-store");
    const zip = exported.rawPayload;
    expect(decodeMnemoArchive(zip)).toMatchObject({
      objects: [],
      pluginObjects: [object],
      sources: [],
      assets: [],
    });
    expect((await preview(destination, zip, false)).statusCode).toBe(400);
    const response = await preview(destination, zip);
    expect(response.statusCode, response.body).toBe(200);
    expect(response.body).not.toContain(object.data.text);
    const details = response.json<Preview>();
    expect(details.objects[0]).toMatchObject({ id: object.id, status: "new", revision: null });
    const header = {
      archiveDigest: details.archiveDigest,
      choices: [{ id: object.id, revision: null }],
    };
    expect((await apply(destination, zip, header)).statusCode).toBe(400);
    expect(ctx.plugins.objects(destination, object.type)).toEqual([]);

    const listen = vi.fn();
    const unsubscribe = ctx.bus.on(listen);
    const [first, second] = await Promise.all([
      apply(destination, zip, { ...header, ...consent }),
      apply(destination, zip, { ...header, ...consent }),
    ]);
    expect(first.statusCode, first.body).toBe(200);
    expect(second.statusCode, second.body).toBe(200);
    expect([first.json().objects[0].status, second.json().objects[0].status].sort()).toEqual([
      "created",
      "identical",
    ]);
    expect(ctx.plugins.archiveObject(destination, object.type, object.id)).toEqual(object);
    expect(listen).toHaveBeenCalledExactlyOnceWith({
      kind: "plugin.event",
      workspaceId: destination,
      plugin: object.type,
      name: "objects_changed",
      data: [object.id],
    });
    unsubscribe();
    expect(
      ctx.db.prepare("SELECT * FROM plugin_reviews WHERE workspace_id = ?").all(destination),
    ).toEqual([]);
    expect(ctx.db.prepare("SELECT * FROM plugin_permissions").all()).toEqual([]);
  });

  it("detects stale conflicts, skips and duplicates without overwriting", async () => {
    const destination = ctx.store.createWorkspace({ name: "Destination" }).id;
    ctx.plugins.insertArchiveObject(destination, { ...object, title: "Previously edited" });
    const zip = archive();
    const response = await preview(destination, zip);
    expect(response.statusCode, response.body).toBe(200);
    const details = response.json<Preview>();
    const [entry] = details.objects;
    expect(entry.status).toBe("conflict");
    const choose = (action?: "replace" | "skip" | "duplicate", revision = entry.revision) =>
      apply(destination, zip, {
        ...consent,
        archiveDigest: details.archiveDigest,
        choices: [{ id: object.id, revision, action }],
      });
    expect((await choose()).statusCode).toBe(409);
    expect((await choose("replace")).json().error).toMatch(/Duplicate or Skip/);
    expect((await choose("duplicate", "0".repeat(64))).statusCode).toBe(409);
    expect((await choose("skip")).json().objects).toEqual([
      { id: object.id, sourceId: object.id, status: "skipped" },
    ]);
    const first = await choose("duplicate");
    expect(first.statusCode, first.body).toBe(200);
    const { id } = first.json().objects[0];
    expect(id).not.toBe(object.id);
    expect(first.json().objects[0].status).toBe("duplicated");
    expect((await choose("duplicate")).json().objects[0]).toMatchObject({
      id,
      status: "identical",
    });
    expect(ctx.plugins.archiveObject(destination, object.type, id)).toEqual({ ...object, id });
    expect(ctx.plugins.get(destination, object.type, object.id).title).toBe("Previously edited");
    expect(ctx.plugins.objects(destination, object.type)).toHaveLength(2);
  });

  it("rejects missing, changed and invalid plugin schemas at both endpoints before writing", async () => {
    const destination = ctx.store.createWorkspace({ name: "Destination" }).id;
    const invalidArchives = [
      [archive({ ...object, type: "missing" }), /Install and enable it/, 404],
      [archive({ ...object, version: "2.0.0" }), /requires @mnemo\/fixture version 2\.0\.0/],
      [archive({ ...object, data: { text: false } }), /rejected the archived object data/],
      [archive({ ...object, data: { text: " Timelines " } }), /stored object data format/],
    ] as const;
    for (const [zip, message, status = 400] of invalidArchives) {
      const inspected = await preview(destination, zip);
      expect(inspected.statusCode, inspected.body).toBe(status);
      expect(inspected.json().error).toMatch(message);
      const imported = await apply(destination, zip, {
        ...consent,
        archiveDigest: createHash("sha256").update(zip).digest("hex"),
        choices: [{ id: object.id, revision: null }],
      });
      expect(imported.statusCode, imported.body).toBe(status);
      expect(imported.json().error).toMatch(message);
    }
    expect(ctx.plugins.objects(destination, object.type)).toEqual([]);
  });
});

describe("mixed subject archives", () => {
  type MixedPreview = {
    archiveDigest: string;
    canApply: boolean;
    sourceMaterialAvailable: boolean;
    objects: { id: string; revision: string | null; status: string }[];
    pluginObjects: { id: string; revision: string | null; status: string; version: string }[];
  };
  const mixedPreview = (subject: string, zip: Buffer, include: boolean) =>
    app.inject({
      method: "POST",
      url: `/api/subjects/${subject}/archive/preview${include ? "?includeSourceMaterial=true" : ""}`,
      headers: { "content-type": ARCHIVE_TYPE },
      payload: zip,
    });
  const mixedApply = (subject: string, zip: Buffer, header: unknown) => {
    const encoded = Buffer.from(JSON.stringify(header));
    const length = Buffer.alloc(4);
    length.writeUInt32BE(encoded.length);
    return app.inject({
      method: "POST",
      url: `/api/subjects/${subject}/archive/import`,
      headers: { "content-type": ARCHIVE_IMPORT_TYPE },
      payload: Buffer.concat([length, encoded, zip]),
    });
  };
  const mixedExport = async (subject: string) => {
    const response = await app.inject({
      method: "POST",
      url: `/api/subjects/${subject}/archive.mnemo`,
      payload: { ...consent, includePluginData: true },
    });
    expect(response.statusCode, response.body).toBe(200);
    return response.rawPayload;
  };

  it("exports plugin data only with a second opt-in and never review history", async () => {
    const origin = ctx.store.createWorkspace({ name: "Origin" }).id;
    const deck = ctx.store.createObject(origin, createBody("deck"));
    ctx.plugins.insertArchiveObject(origin, object);
    ctx.db
      .prepare("INSERT INTO plugin_reviews VALUES (?, ?, ?, ?, ?)")
      .run(origin, object.type, object.id, "review-marker", "{}");
    const url = `/api/subjects/${origin}/archive.mnemo`;
    const plain = await app.inject({ method: "POST", url, payload: consent });
    expect(plain.statusCode, plain.body).toBe(200);
    expect(decodeMnemoArchive(plain.rawPayload).pluginObjects).toEqual([]);
    const withPlugins = { ...consent, includePluginData: true };
    const single = `/api/subjects/${origin}/objects/${deck.id}/archive.mnemo`;
    expect(
      (await app.inject({ method: "POST", url: single, payload: withPlugins })).statusCode,
    ).toBe(400);
    expect(
      (await app.inject({ method: "POST", url, payload: { includePluginData: true } })).statusCode,
    ).toBe(400);
    const zip = await mixedExport(origin);
    const decoded = decodeMnemoArchive(zip);
    expect(decoded.objects.map(({ id }) => id)).toEqual([deck.id]);
    expect(decoded.pluginObjects).toEqual([object]);
    expect(decoded.manifest).toMatchObject({ version: 2, sourceMaterialIncluded: true });
    const raw = zip.toString("latin1");
    expect(raw).not.toContain("plugin.cjs");
    expect(raw).not.toContain("review-marker");
  });

  it("requires consent and preflights plugin rows before importing core and plugin objects", async () => {
    const origin = ctx.store.createWorkspace({ name: "Origin" }).id;
    const destination = ctx.store.createWorkspace({ name: "Destination" }).id;
    const deck = ctx.store.createObject(origin, createBody("deck"));
    ctx.plugins.insertArchiveObject(origin, object);
    const zip = await mixedExport(origin);

    const blind = await mixedPreview(destination, zip, false);
    expect(blind.statusCode, blind.body).toBe(200);
    expect(blind.json<MixedPreview>()).toMatchObject({
      canApply: false,
      sourceMaterialAvailable: true,
      pluginObjects: [{ id: object.id, status: "new", version: "1.0.0" }],
    });
    expect(blind.body).not.toContain(object.data.text);

    const response = await mixedPreview(destination, zip, true);
    expect(response.statusCode, response.body).toBe(200);
    const details = response.json<MixedPreview>();
    expect(details.canApply).toBe(true);
    const choices = [
      { id: deck.id, revision: null },
      { id: object.id, revision: null },
    ];
    const header = { archiveDigest: details.archiveDigest, choices };
    expect((await mixedApply(destination, zip, header)).json().error).toMatch(/explicit consent/);
    const partial = { ...header, ...consent, choices: choices.slice(0, 1) };
    expect((await mixedApply(destination, zip, partial)).statusCode).toBe(400);
    expect(ctx.store.objects(destination)).toEqual([]);
    expect(ctx.plugins.objects(destination, object.type)).toEqual([]);

    const imported = await mixedApply(destination, zip, { ...header, ...consent });
    expect(imported.statusCode, imported.body).toBe(200);
    expect(imported.json().objects).toEqual([
      { sourceId: deck.id, id: deck.id, status: "created" },
      { sourceId: object.id, id: object.id, status: "created" },
    ]);
    expect(ctx.plugins.archiveObject(destination, object.type, object.id)).toEqual(object);
    expect(ctx.store.objects(destination).map(({ id }) => id)).toEqual([deck.id]);

    const again = (await mixedPreview(destination, zip, true)).json<MixedPreview>();
    expect(again.objects[0]?.status).toBe("identical");
    expect(again.pluginObjects[0]?.status).toBe("identical");
  });

  it("writes nothing when a plugin record fails the schema preflight", async () => {
    const origin = ctx.store.createWorkspace({ name: "Origin" }).id;
    const destination = ctx.store.createWorkspace({ name: "Destination" }).id;
    const deck = ctx.store.createObject(origin, createBody("deck"));
    const zip = Buffer.from(
      encodeMnemoArchive({
        kind: "subject",
        title: "Mixed",
        objects: [deck],
        pluginObjects: [{ ...object, data: { text: false } }],
        ...consent,
      }),
    );
    const inspected = await mixedPreview(destination, zip, true);
    expect(inspected.statusCode).toBe(400);
    expect(inspected.json().error).toMatch(/rejected the archived object data/);
    const imported = await mixedApply(destination, zip, {
      ...consent,
      archiveDigest: createHash("sha256").update(zip).digest("hex"),
      choices: [
        { id: deck.id, revision: null },
        { id: object.id, revision: null },
      ],
    });
    expect(imported.statusCode).toBe(400);
    expect(ctx.store.objects(destination)).toEqual([]);
    expect(ctx.plugins.objects(destination, object.type)).toEqual([]);
  });
});
