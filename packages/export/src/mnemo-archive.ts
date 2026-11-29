import {
  ASSET_NAME_PATTERN,
  IdSchema,
  OBJECT_FILE_MIGRATIONS,
  SourceChunksSchema,
  SourceMetaSchema,
  ValidationError,
  parseObjectFileDocument,
  parseOrThrow,
  toStableJson,
  versionedFileDocument,
  type LearningObject,
  type SourceChunk,
  type SourceMeta,
} from "@mnemo/core";
import { zipSync } from "fflate";
import { z } from "zod";
import {
  MNEMO_ARCHIVE_LIMITS,
  archiveLimits,
  isArchivePath,
  isPortableId,
  readBoundedZip,
  type MnemoArchiveLimits,
} from "./bounded-zip.js";

export { MNEMO_ARCHIVE_LIMITS, type MnemoArchiveLimits };
export const MNEMO_ARCHIVE_VERSION = 1;
const ARCHIVE_ID = IdSchema.refine(isPortableId, "ID is not a portable filename");
const TITLE = z.string().trim().min(1).max(300);
const ASSET_NAME = z
  .string()
  .regex(ASSET_NAME_PATTERN)
  .refine((name) => isArchivePath(`assets/${name}`));
const PAGE = z.number().int().positive();
const manifestSchema = z.strictObject({
  format: z.literal("mnemo"),
  version: z.literal(MNEMO_ARCHIVE_VERSION),
  kind: z.enum(["object", "subject"]),
  title: TITLE,
  sourceMaterialIncluded: z.boolean(),
  objectIds: z.array(ARCHIVE_ID).max(MNEMO_ARCHIVE_LIMITS.entries),
  citations: z
    .array(z.strictObject({ objectId: ARCHIVE_ID, title: TITLE, page: PAGE.optional() }))
    .max(100_000),
  sources: z
    .array(z.strictObject({ id: ARCHIVE_ID, original: z.boolean() }))
    .max(MNEMO_ARCHIVE_LIMITS.entries),
  assets: z.array(ASSET_NAME).max(MNEMO_ARCHIVE_LIMITS.entries),
  omittedAssets: z.array(ASSET_NAME).max(MNEMO_ARCHIVE_LIMITS.entries),
});

export type MnemoArchiveManifest = z.output<typeof manifestSchema>;

export interface MnemoArchiveSource {
  meta: SourceMeta;
  markdown: string;
  chunks: SourceChunk[];
  original?: Uint8Array;
}

export interface MnemoArchiveAsset {
  name: string;
  bytes: Uint8Array;
}

export interface EncodeMnemoArchiveInput {
  kind: MnemoArchiveManifest["kind"];
  title: string;
  objects: readonly LearningObject[];
  /** Safe citation metadata. Lookup IDs are for matching only and never serialized here. */
  sourceTitles?: readonly {
    id: string;
    title: string;
    pagesByChunk?: Readonly<Record<number, number>>;
  }[];
  /** Explicit consent. Image assets may be copies of source images, so the same choice covers them. */
  includeSourceMaterial?: true;
  sources?: readonly MnemoArchiveSource[];
  assets?: readonly MnemoArchiveAsset[];
}

export interface DecodedMnemoArchive {
  manifest: MnemoArchiveManifest;
  objects: LearningObject[];
  sources: MnemoArchiveSource[];
  assets: MnemoArchiveAsset[];
}

interface ArchiveOptions {
  limits?: Partial<MnemoArchiveLimits>;
}

const bytes = (value: unknown): Uint8Array => Buffer.from(toStableJson(value));
const objectPath = (id: string) => `objects/${id}.json`;
const sourcePath = (id: string, file: string) => `sources/${id}/${file}`;
const assetPath = (name: string) => `assets/${name}`;

function unique(values: readonly string[], label: string): void {
  if (new Set(values.map((item) => item.toLowerCase())).size !== values.length)
    throw new ValidationError(`Duplicate archive ${label}`);
}

function referencedAssets(objects: readonly LearningObject[]): Set<string> {
  return new Set(
    objects.flatMap((object) => (object.type === "image_occlusion" ? [object.image.asset] : [])),
  );
}

function safeOriginalFilename(file: string): boolean {
  return (
    Buffer.byteLength(file) <= 255 &&
    file.trim() === file &&
    !/[. ]$/.test(file) &&
    !Array.from(file).some((char) => char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char)) &&
    !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)/i.test(file)
  );
}

function validateAsset({ name, bytes: content }: MnemoArchiveAsset): void {
  parseOrThrow(ASSET_NAME, name);
  const header = Buffer.from(content.subarray(0, 12));
  const ext = name.split(".").at(-1)?.toLowerCase();
  const valid =
    ext === "png"
      ? header.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      : ext === "jpg" || ext === "jpeg"
        ? header[0] === 255 && header[1] === 216
        : ext === "gif"
          ? /^GIF8[79]a$/.test(header.toString("ascii", 0, 6))
          : ext === "webp" &&
            header.toString("ascii", 0, 4) === "RIFF" &&
            header.toString("ascii", 8, 12) === "WEBP";
  if (!valid) throw new ValidationError("Archive asset content does not match its image name");
}

function validateSource(source: {
  meta: unknown;
  chunks: unknown;
  markdown: string;
  original?: Uint8Array;
}): MnemoArchiveSource {
  const meta = parseOrThrow(SourceMetaSchema, source.meta);
  parseOrThrow(ARCHIVE_ID, meta.id);
  const chunks = parseOrThrow(SourceChunksSchema, source.chunks);
  if (chunks.some(({ index }, i) => index !== i))
    throw new ValidationError("Source chunk indexes must start at zero and be contiguous");
  if (source.original !== undefined) {
    if (!meta.file || !safeOriginalFilename(meta.file) || source.original.byteLength < 1)
      throw new ValidationError("Source original has an unsafe name or no content");
  } else if (meta.file !== undefined) {
    throw new ValidationError("Source metadata names a missing original");
  }
  return { ...source, meta, chunks };
}

export function encodeMnemoArchive(
  input: EncodeMnemoArchiveInput,
  options: ArchiveOptions = {},
): Uint8Array {
  const limits = archiveLimits(options.limits);
  const objects = input.objects.map((object) => parseObjectFileDocument(object).data);
  const objectIds = objects.map(({ id }) => parseOrThrow(ARCHIVE_ID, id));
  unique(objectIds, "object IDs");
  const mentionedSources = new Set(
    objects.flatMap((object) => object.sourceRefs.map((ref) => ref.sourceId)),
  );
  const sourceMaterialIncluded = input.includeSourceMaterial === true;
  const sources = sourceMaterialIncluded
    ? (input.sources ?? [])
        .filter(({ meta }) => mentionedSources.has(meta.id))
        .map((source) => {
          const { file, ...meta } = source.meta;
          return validateSource({
            ...source,
            meta: source.original && file !== undefined ? { ...meta, file } : meta,
          });
        })
    : [];
  const included = new Map(sources.map((source) => [source.meta.id, source]));
  unique(
    sources.map((source) => source.meta.id),
    "source IDs",
  );
  const requiredAssets = referencedAssets(objects);
  const assets = sourceMaterialIncluded
    ? (input.assets ?? []).filter(({ name }) => requiredAssets.has(name))
    : [];
  unique(
    assets.map(({ name }) => name),
    "asset names",
  );
  const includedAssets = new Set(assets.map(({ name }) => name));
  const titles = new Map((input.sourceTitles ?? []).map((source) => [source.id, source]));
  const citations: MnemoArchiveManifest["citations"] = [];
  const seenCitations = new Set<string>();

  for (const object of objects) {
    object.sourceRefs = object.sourceRefs.filter((ref) => {
      const material = included.get(ref.sourceId);
      if (material && (ref.chunk === undefined || material.chunks[ref.chunk] !== undefined))
        return true;
      const metadata = titles.get(ref.sourceId);
      const title = metadata?.title ?? material?.meta.title ?? "Source";
      const page =
        ref.page ?? (ref.chunk === undefined ? undefined : metadata?.pagesByChunk?.[ref.chunk]);
      const citation = { objectId: object.id, title, ...(page === undefined ? {} : { page }) };
      const key = JSON.stringify(citation);
      if (!seenCitations.has(key)) {
        seenCitations.add(key);
        citations.push(citation);
      }
      return false;
    });
  }

  const usedSources = new Set(
    objects.flatMap((object) => object.sourceRefs.map(({ sourceId }) => sourceId)),
  );
  const exportedSources = sources.filter((source) => usedSources.has(source.meta.id));
  const manifest = parseOrThrow(manifestSchema, {
    format: "mnemo",
    version: MNEMO_ARCHIVE_VERSION,
    kind: input.kind,
    title: input.title,
    sourceMaterialIncluded,
    objectIds,
    citations,
    sources: exportedSources.map(({ meta, original }) => ({
      id: meta.id,
      original: original !== undefined,
    })),
    assets: assets.map(({ name }) => name),
    omittedAssets: [...requiredAssets].filter((name) => !includedAssets.has(name)),
  });
  validateLayout(manifest);
  const files: Record<string, Uint8Array> = { "manifest.json": bytes(manifest) };
  for (const object of objects)
    files[objectPath(object.id)] = bytes(versionedFileDocument(object, OBJECT_FILE_MIGRATIONS));
  for (const source of exportedSources) {
    const { id } = source.meta;
    files[sourcePath(id, "meta.json")] = bytes(source.meta);
    files[sourcePath(id, "extracted.md")] = Buffer.from(source.markdown);
    files[sourcePath(id, "chunks.json")] = bytes(source.chunks);
    if (source.original) files[sourcePath(id, "original.bin")] = source.original;
  }
  for (const asset of assets) {
    validateAsset(asset);
    files[assetPath(asset.name)] = asset.bytes;
  }
  let expanded = 0;
  if (Object.keys(files).length > limits.entries)
    throw new ValidationError("Archive has too many entries");
  for (const file of Object.values(files)) {
    expanded += file.length;
    if (file.length > limits.entryBytes || expanded > limits.expandedBytes)
      throw new ValidationError("Expanded archive is too large");
  }
  const output = zipSync(files, { level: 3 });
  if (output.length > limits.archiveBytes) throw new ValidationError("Archive is too large");
  return output;
}

function validateLayout(manifest: MnemoArchiveManifest): void {
  if (manifest.kind === "object" && manifest.objectIds.length !== 1)
    throw new ValidationError("A single-object archive must have exactly one object");
  unique(manifest.objectIds, "object IDs");
  unique(
    manifest.sources.map(({ id }) => id),
    "source IDs",
  );
  unique([...manifest.assets, ...manifest.omittedAssets], "asset names");
  if (!manifest.sourceMaterialIncluded && (manifest.sources.length || manifest.assets.length))
    throw new ValidationError("Private archive declares source material");
  const ids = new Set(manifest.objectIds);
  if (manifest.citations.some(({ objectId }) => !ids.has(objectId)))
    throw new ValidationError("Citation does not identify an archived object");
}

const utf8 = new TextDecoder("utf-8", { fatal: true });
function decodeText(data: Uint8Array): string {
  try {
    return utf8.decode(data);
  } catch {
    throw new ValidationError("Archive contains invalid UTF-8");
  }
}

function decodeJson(data: Uint8Array): unknown {
  try {
    return JSON.parse(decodeText(data)) as unknown;
  } catch {
    throw new ValidationError("Archive contains invalid JSON");
  }
}

/** Validate every entry before returning in-memory objects. The codec never extracts files. */
export function decodeMnemoArchive(
  input: Uint8Array,
  options: ArchiveOptions = {},
): DecodedMnemoArchive {
  const files = readBoundedZip(input, archiveLimits(options.limits));
  const take = (name: string): Uint8Array => {
    const item = files.get(name);
    if (!item) throw new ValidationError(`Archive is missing ${name}`);
    files.delete(name);
    return item;
  };
  const manifest = parseOrThrow(manifestSchema, decodeJson(take("manifest.json")), "manifest");
  validateLayout(manifest);
  const objects = manifest.objectIds.map((id) => {
    let object: LearningObject;
    try {
      object = parseObjectFileDocument(decodeJson(take(objectPath(id)))).data;
    } catch (error) {
      if (error instanceof ValidationError) throw error;
      throw new ValidationError("Archive contains an invalid learning object");
    }
    if (object.id !== id) throw new ValidationError("Object ID does not match its manifest");
    return object;
  });
  const sources = manifest.sources.map(({ id, original }) => {
    const meta = parseOrThrow(SourceMetaSchema, decodeJson(take(sourcePath(id, "meta.json"))));
    if (meta.id !== id) throw new ValidationError("Source ID does not match its manifest");
    return validateSource({
      meta,
      markdown: decodeText(take(sourcePath(id, "extracted.md"))),
      chunks: decodeJson(take(sourcePath(id, "chunks.json"))),
      ...(original ? { original: take(sourcePath(id, "original.bin")) } : {}),
    });
  });
  const bySource = new Map(sources.map((source) => [source.meta.id, source]));
  const usedSources = new Set<string>();
  for (const { sourceRefs } of objects) {
    for (const { sourceId, chunk } of sourceRefs) {
      const source = bySource.get(sourceId);
      if (!source || (chunk !== undefined && !source.chunks[chunk]))
        throw new ValidationError("Object references unavailable archive source material");
      usedSources.add(sourceId);
    }
  }
  if (usedSources.size !== sources.length)
    throw new ValidationError("Archive contains unrelated source material");
  const requiredAssets = referencedAssets(objects);
  const declaredAssets = [...manifest.assets, ...manifest.omittedAssets];
  if (
    requiredAssets.size !== declaredAssets.length ||
    declaredAssets.some((name) => !requiredAssets.has(name))
  )
    throw new ValidationError("Archive asset list does not match the objects");
  const assets = manifest.assets.map((name) => {
    const asset = { name, bytes: take(assetPath(name)) };
    validateAsset(asset);
    return asset;
  });
  if (files.size) throw new ValidationError("Archive contains unlisted entries");
  return { manifest, objects, sources, assets };
}
