import {
  LearningObjectSchema,
  ValidationError,
  type LearningObject,
  type SourceMeta,
} from "@mnemo/core";
import { fixture } from "@mnemo/core/fixtures";
import { unzipSync, zipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  decodeMnemoArchive,
  encodeMnemoArchive,
  type EncodeMnemoArchiveInput,
} from "./mnemo-archive.js";

const string = (data: Uint8Array | undefined) => Buffer.from(data ?? []).toString("utf8");
const json = (value: unknown) => Buffer.from(JSON.stringify(value));
const date = "2026-11-28T09:00:00.000Z";
const deck = { ...LearningObjectSchema.parse(fixture("deck")), sourceRefs: [] };
const map = LearningObjectSchema.parse(fixture("mindmap"));
const imageObject = LearningObjectSchema.parse(fixture("image_occlusion"));
if (imageObject.type !== "image_occlusion") throw new Error("Missing image fixture");

const pluginObject = {
  id: "7d52d352-fda3-4143-9d73-d7fa4c49ee04",
  type: "@mnemo/timeline",
  version: "1.0.0",
  title: "First flights",
  data: { events: [{ id: "jet", text: "Private study passage" }] },
};

const input: EncodeMnemoArchiveInput = { kind: "object", title: "Study set", objects: [deck] };
const article: SourceMeta = {
  id: "private-source",
  title: "Positive report",
  kind: "pdf",
  createdAt: date,
  file: "Paper.pdf",
  summary: "Hidden extractive summary",
};
const material = {
  meta: article,
  markdown: "PRIVATE EXTRACTED HANDOUT",
  chunks: [{ index: 0, page: 5, text: "PRIVATE CHUNK" }],
  original: Buffer.from("PRIVATE ORIGINAL"),
};
const cited: LearningObject = { ...deck, sourceRefs: [{ sourceId: article.id, chunk: 0 }] };
const image = {
  name: imageObject.image.asset,
  bytes: Buffer.from(
    "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAACklEQVQIHWP4DwQACfsD/QMs7sMAAAAASUVORK5CYII=",
    "base64",
  ),
};

describe("portable Mnemo archives", () => {
  it("round-trips validated objects with stable IDs and disk schema versions", () => {
    const zip = encodeMnemoArchive({ ...input, kind: "subject", objects: [deck, map] });
    const archive = decodeMnemoArchive(zip);
    expect(archive.objects).toEqual([deck, map]);
    expect(archive.manifest).toMatchObject({
      version: 1,
      kind: "subject",
      objectIds: [deck.id, map.id],
    });
    expect(
      JSON.parse(string(unzipSync(zip)[`objects/${deck.id}.json`])).schemaVersion,
    ).toBeGreaterThanOrEqual(1);
  });

  it("strips source identities, source and image bytes, and review data by default", () => {
    const injected = { ...cited, history: "PRIVATE REVIEW DATA" };
    const zip = encodeMnemoArchive({
      ...input,
      kind: "subject",
      objects: [injected, imageObject],
      sources: [material],
      assets: [image],
      sourceTitles: [{ id: article.id, title: article.title, pagesByChunk: { 0: 5 } }],
    });
    const result = decodeMnemoArchive(zip);
    expect(result.objects[0]?.sourceRefs).toEqual([]);
    expect(cited.sourceRefs).toEqual([{ sourceId: article.id, chunk: 0 }]);
    expect(result.manifest.citations).toEqual([
      { objectId: deck.id, title: article.title, page: 5 },
    ]);
    expect(result.manifest.omittedAssets).toEqual([image.name]);
    expect(result.manifest.sourceMaterialIncluded).toBe(false);
    expect(result.sources).toEqual([]);
    expect(result.assets).toEqual([]);
    const files = unzipSync(zip);
    expect(Object.keys(files)).toEqual([
      "manifest.json",
      `objects/${deck.id}.json`,
      `objects/${imageObject.id}.json`,
    ]);
    const content = Object.values(files).map(string).join("\n");
    expect(content).not.toMatch(/PRIVATE|private-source|Hidden extractive summary|Paper\.pdf/);
  });

  it("includes only referenced source bodies and required image assets after explicit opt-in", () => {
    const archived = decodeMnemoArchive(
      encodeMnemoArchive({
        ...input,
        kind: "subject",
        objects: [cited, imageObject],
        includeSourceMaterial: true,
        sources: [material, { ...material, meta: { ...article, id: "unrelated" } }],
        assets: [image],
      }),
    );
    expect(archived.manifest.sourceMaterialIncluded).toBe(true);
    expect(archived.objects).toEqual([cited, imageObject]);
    expect(archived.sources.map(({ meta }) => meta.id)).toEqual([article.id]);
    expect(archived.sources[0]?.chunks).toEqual(material.chunks);
    expect(string(archived.sources[0]?.original)).toBe("PRIVATE ORIGINAL");
    expect(Buffer.from(archived.assets[0]?.bytes ?? [])).toEqual(image.bytes);
    expect(archived.manifest.omittedAssets).toEqual([]);
  });

  it("does not create broken references if an opted-in source omits a chunk", () => {
    const archived = decodeMnemoArchive(
      encodeMnemoArchive({
        ...input,
        objects: [cited],
        includeSourceMaterial: true,
        sources: [{ ...material, chunks: [] }],
      }),
    );
    expect(archived.sources).toEqual([]);
    expect(archived.objects[0]?.sourceRefs).toEqual([]);
    expect(archived.manifest.citations).toEqual([{ objectId: deck.id, title: article.title }]);
  });

  it("rejects unsafe original names and mismatched image payloads", () => {
    expect(() =>
      encodeMnemoArchive({
        ...input,
        objects: [cited],
        includeSourceMaterial: true,
        sources: [{ ...material, meta: { ...article, file: "../notes.pdf" } }],
      }),
    ).toThrow(/unsafe name/);
    expect(() =>
      encodeMnemoArchive({
        ...input,
        objects: [imageObject],
        includeSourceMaterial: true,
        assets: [{ ...image, bytes: Buffer.from("<html>") }],
      }),
    ).toThrow(/image name/);
  });
});

describe("plugin object archives", () => {
  const pluginArchive: EncodeMnemoArchiveInput = {
    kind: "object",
    title: "First flights",
    objects: [],
    pluginObjects: [pluginObject],
    includeSourceMaterial: true,
  };

  it("round-trips a plugin object as data with a versioned identity and explicit consent", () => {
    const zip = encodeMnemoArchive(pluginArchive);
    const archive = decodeMnemoArchive(zip);
    expect(archive.objects).toEqual([]);
    expect(archive.pluginObjects).toEqual([pluginObject]);
    expect(archive.manifest).toMatchObject({
      version: 2,
      sourceMaterialIncluded: true,
      pluginObjects: [
        { id: pluginObject.id, type: pluginObject.type, version: pluginObject.version },
      ],
    });
    expect(Object.keys(unzipSync(zip))).toEqual([
      "manifest.json",
      "plugin-objects/" + pluginObject.id + ".json",
    ]);
    expect(() =>
      encodeMnemoArchive({ ...input, kind: "subject", pluginObjects: [pluginObject] }),
    ).toThrow(/explicit source material consent/);
    expect(decodeMnemoArchive(encodeMnemoArchive(input))).toMatchObject({
      manifest: { version: 1 },
      pluginObjects: [],
    });
  });

  it("rejects undeclared plugin data, grant metadata, and mismatched identities", () => {
    const archive = encodeMnemoArchive(pluginArchive);
    const files = unzipSync(archive);
    const file = "plugin-objects/" + pluginObject.id + ".json";
    const { manifest } = decodeMnemoArchive(archive);
    expect(() =>
      decodeMnemoArchive(
        zipSync({
          ...files,
          "manifest.json": json({ ...manifest, sourceMaterialIncluded: false }),
        }),
      ),
    ).toThrow(ValidationError);
    expect(() =>
      decodeMnemoArchive(
        zipSync({ ...files, [file]: json({ ...pluginObject, version: "2.0.0" }) }),
      ),
    ).toThrow(/identity does not match/);
    expect(() =>
      decodeMnemoArchive(
        zipSync({ ...files, [file]: json({ ...pluginObject, permissions: ["network"] }) }),
      ),
    ).toThrow(ValidationError);
    expect(() =>
      decodeMnemoArchive(zipSync({ ...files, "plugins/example/plugin.cjs": json("bundle") })),
    ).toThrow(/unsafe or duplicate entry path/);
    expect(() =>
      decodeMnemoArchive(
        zipSync({ ...unzipSync(encodeMnemoArchive(input)), [file]: json(pluginObject) }),
      ),
    ).toThrow(/unlisted entries/);
  });

  it("bounds plugin payloads and checks IDs across object types", () => {
    expect(() =>
      encodeMnemoArchive({
        ...pluginArchive,
        kind: "subject",
        objects: [{ ...deck, id: pluginObject.id.toUpperCase() }],
      }),
    ).toThrow(/Duplicate archive object IDs/);
    expect(() =>
      encodeMnemoArchive({
        ...pluginArchive,
        pluginObjects: [{ ...pluginObject, data: "a".repeat(1024 * 1024) }],
      }),
    ).toThrow(/Plugin archive object is too large/);
    const nested = Array.from({ length: 42 }).reduce<unknown>((value) => [value], null);
    const zip = encodeMnemoArchive(pluginArchive);
    const files = unzipSync(zip);
    const file = "plugin-objects/" + pluginObject.id + ".json";
    expect(() =>
      decodeMnemoArchive(zipSync({ ...files, [file]: json({ ...pluginObject, data: nested }) })),
    ).toThrow(/nested too deeply/);
    const unsupportedData = { ["__proto__"]: { text: "preserve or reject" } };
    expect(() =>
      decodeMnemoArchive(
        zipSync({ ...files, [file]: json({ ...pluginObject, data: unsupportedData }) }),
      ),
    ).toThrow(/unsupported key/);
  });
});

describe("defensive ZIP and schema handling", () => {
  it.each([
    "../manifest.json",
    "/manifest.json",
    "C:/manifest.json",
    "objects/CON.json",
    "objects\\a.json",
    "review.json",
  ])("rejects unsupported path %s", (name) =>
    expect(() => decodeMnemoArchive(zipSync({ [name]: json({}) }))).toThrow(
      /unsafe or duplicate entry path/,
    ),
  );

  it("rejects case-folded paths and corrupted ZIP content", () => {
    expect(() =>
      decodeMnemoArchive(zipSync({ "objects/A.json": json({}), "objects/a.json": json({}) })),
    ).toThrow(/unsafe or duplicate entry path/);
    const corrupt = zipSync({ "manifest.json": json({ x: 1 }) }, { level: 0 });
    const start = 30 + "manifest.json".length;
    corrupt[start] = (corrupt[start] ?? 0) ^ 1;
    expect(() => decodeMnemoArchive(corrupt)).toThrow(/checksum mismatch/);
  });

  it("limits both declared and actual decompression before validating object data", () => {
    const archive = zipSync({ "manifest.json": Buffer.alloc(8192, 65) });
    expect(() => decodeMnemoArchive(archive, { limits: { entryBytes: 1024 } })).toThrow(
      /expanded archive is too large/,
    );
    const view = new DataView(archive.buffer, archive.byteOffset, archive.byteLength);
    const central = view.getUint32(archive.length - 22 + 16, true);
    view.setUint32(22, 10, true);
    view.setUint32(central + 24, 10, true);
    expect(() => decodeMnemoArchive(archive)).toThrow(/decompressed within its declared size/);
    const normal = encodeMnemoArchive(input);
    expect(() => decodeMnemoArchive(normal, { limits: { archiveBytes: 3 } })).toThrow(
      /archive is too large/,
    );
    expect(() => decodeMnemoArchive(normal, { limits: { entries: 1 } })).toThrow(
      /invalid central directory/,
    );
    expect(() => decodeMnemoArchive(normal, { limits: { expandedBytes: 3 } })).toThrow(
      /expanded archive is too large/,
    );
  });

  it("rejects unlisted entries, mismatched object IDs, and unsupported manifest versions", () => {
    const files = unzipSync(encodeMnemoArchive(input));
    expect(() =>
      decodeMnemoArchive(zipSync({ ...files, "objects/extra.json": json(deck) })),
    ).toThrow(/unlisted/);
    expect(() =>
      decodeMnemoArchive(
        zipSync({ ...files, [`objects/${deck.id}.json`]: json({ ...deck, id: "other" }) }),
      ),
    ).toThrow(/does not match its manifest/);
    const manifest = JSON.parse(string(files["manifest.json"]));
    expect(() =>
      decodeMnemoArchive(zipSync({ ...files, "manifest.json": json({ ...manifest, version: 3 }) })),
    ).toThrow(ValidationError);
  });
});
