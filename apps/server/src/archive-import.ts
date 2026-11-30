import { createHash } from "node:crypto";
import {
  ConflictError,
  IdSchema,
  ValidationError,
  toStableJson,
  type LearningObject,
} from "@mnemo/core";
import { MNEMO_ARCHIVE_LIMITS, decodeMnemoArchive, type DecodedMnemoArchive } from "@mnemo/export";
import { z } from "zod";
import { parse } from "./http.js";
import type { AppContext } from "./context.js";
import { planPluginImport, pluginPreviewRow } from "./plugin-archive-plan.js";
import { omittedArchiveAsset } from "./storage/assets.js";

export const ARCHIVE_IMPORT_TYPE = "application/vnd.mnemo-import";
export const ARCHIVE_IMPORT_HEADER_BYTES = 256 * 1024;
export const ARCHIVE_IMPORT_BODY_BYTES =
  4 + ARCHIVE_IMPORT_HEADER_BYTES + MNEMO_ARCHIVE_LIMITS.archiveBytes;

const Digest = z.string().regex(/^[0-9a-f]{64}$/);
const ImportHeader = z.strictObject({
  archiveDigest: Digest,
  includeSourceMaterial: z.literal(true).optional(),
  choices: z
    .array(
      z.strictObject({
        id: IdSchema,
        revision: Digest.nullable(),
        action: z.enum(["duplicate", "replace", "skip"]).optional(),
      }),
    )
    .max(MNEMO_ARCHIVE_LIMITS.entries),
});
type ImportHeader = z.output<typeof ImportHeader>;

interface ImportPlan {
  object: LearningObject;
  status: "created" | "replaced" | "duplicated" | "skipped" | "identical";
}

const sha256 = (value: string | Uint8Array) => createHash("sha256").update(value).digest("hex");
const revision = (object: LearningObject) => sha256(toStableJson(object));
function contentRevision({ createdAt: _created, updatedAt: _updated, ...content }: LearningObject) {
  // Store creates its own timestamps. Content identity must survive those changes on retry.
  return sha256(toStableJson(content));
}

function index(objects: readonly LearningObject[]): Map<string, LearningObject> {
  return new Map(objects.map((object) => [object.id.toLowerCase(), object]));
}

function equalContent(a: LearningObject, b: LearningObject): boolean {
  return contentRevision(a) === contentRevision(b);
}

type ArchiveContext = Pick<AppContext, "store" | "sources" | "assets" | "plugins" | "db" | "bus">;

/** Exact active plugin version and schema for every plugin record, before anything is written. */
async function preflightPlugins(ctx: ArchiveContext, archive: DecodedMnemoArchive) {
  for (const object of archive.pluginObjects) await ctx.plugins.validateArchiveObject(object);
}

const pluginLookup = (ctx: ArchiveContext, subjectId: string, type: string) => (id: string) =>
  ctx.plugins.findArchiveObject(subjectId, type, id);

function projectArchive(
  ctx: ArchiveContext,
  subjectId: string,
  archive: DecodedMnemoArchive,
  include: boolean,
) {
  const sources = new Map(
    archive.sources
      .filter(() => include)
      .map((source) => [source.meta.id, ctx.sources.prepareArchiveSource(subjectId, source)]),
  );
  const assets = new Map(
    archive.assets
      .filter(() => include)
      .map(({ name, bytes }) => [name, ctx.assets.prepareArchiveAsset(subjectId, bytes, name)]),
  );
  const objects = archive.objects.map((object): LearningObject => {
    const sourceRefs = object.sourceRefs.flatMap((ref) => {
      const source = sources.get(ref.sourceId);
      return source ? [{ ...ref, sourceId: source.id }] : [];
    });
    if (object.type === "image_occlusion") {
      const { image } = object;
      const asset = assets.get(image.asset)?.name ?? omittedArchiveAsset(image.asset);
      return { ...object, sourceRefs, image: { ...image, asset } };
    }
    return { ...object, sourceRefs };
  });
  const materialById = new Map<string, { write(): void }>();
  for (const source of sources.values()) materialById.set(source.id, source);
  for (const asset of assets.values()) materialById.set(asset.name, asset);
  return { objects, materialById };
}

export async function archivePreview(
  ctx: ArchiveContext,
  subjectId: string,
  input: Uint8Array,
  include: boolean,
) {
  const archive = decodeMnemoArchive(input);
  // Plugin data is only inspected, and plugin code only runs, after explicit consent.
  if (include) await preflightPlugins(ctx, archive);
  const existing = index(ctx.store.objects(subjectId));
  const { objects } = projectArchive(ctx, subjectId, archive, include);
  const pluginRows = archive.pluginObjects.map((object) => ({
    ...pluginPreviewRow(object, pluginLookup(ctx, subjectId, object.type)),
    plugin: true as const,
  }));
  return {
    archiveDigest: sha256(input),
    canApply: include || pluginRows.length === 0,
    sourceMaterialAvailable:
      archive.sources.length > 0 || archive.assets.length > 0 || pluginRows.length > 0,
    manifest: {
      ...archive.manifest,
      omittedAssets: include
        ? archive.manifest.omittedAssets
        : [...archive.manifest.omittedAssets, ...archive.manifest.assets],
    },
    objects: objects.map((object) => {
      const { id, type, title } = object;
      const current = existing.get(id.toLowerCase());
      const status = !current ? "new" : equalContent(current, object) ? "identical" : "conflict";
      return {
        id,
        type,
        title,
        status,
        revision: current ? revision(current) : null,
        ...(current
          ? { existing: { id: current.id, title: current.title, type: current.type } }
          : {}),
      };
    }),
    pluginObjects: pluginRows,
  };
}

export function readArchiveImportEnvelope<T extends z.ZodType<{ archiveDigest: string }>>(
  input: Buffer,
  schema: T,
) {
  if (input.length < 4 || input.length > ARCHIVE_IMPORT_BODY_BYTES)
    throw new ValidationError("Archive import payload size is invalid");
  const headerLength = input.readUInt32BE(0);
  const offset = 4 + headerLength;
  if (headerLength === 0 || headerLength > ARCHIVE_IMPORT_HEADER_BYTES || offset >= input.length)
    throw new ValidationError("Archive import header size is invalid");
  let raw: unknown;
  try {
    raw = JSON.parse(
      new TextDecoder("utf-8", { fatal: true }).decode(input.subarray(4, offset)),
    ) as unknown;
  } catch {
    throw new ValidationError("Archive import header is not valid UTF-8 JSON");
  }
  const header = parse(schema, raw);
  const zip = input.subarray(offset);
  if (header.archiveDigest !== sha256(zip))
    throw new ConflictError(
      "The archive bytes changed. Preview the current archive before importing.",
    );
  return { zip, header };
}

function readImport(input: Buffer): { archive: DecodedMnemoArchive; header: ImportHeader } {
  const { zip, header } = readArchiveImportEnvelope(input, ImportHeader);
  return { archive: decodeMnemoArchive(zip), header };
}

function planImport(
  archive: DecodedMnemoArchive,
  header: ImportHeader,
  subjectId: string,
  existing: Map<string, LearningObject>,
): ImportPlan[] {
  const choices = new Map(header.choices.map((choice) => [choice.id, choice]));
  if (
    choices.size !== header.choices.length ||
    choices.size !== archive.objects.length + archive.pluginObjects.length ||
    archive.pluginObjects.some(({ id }) => !choices.has(id)) ||
    archive.objects.some(({ id }) => !choices.has(id))
  )
    throw new ValidationError("Supply exactly one preview entry for each archive object");

  return archive.objects.map((object) => {
    const choice = choices.get(object.id);
    if (!choice) throw new ValidationError("Archive object has no preview entry");
    const current = existing.get(object.id.toLowerCase());
    if (choice.action && choice.revision === null)
      throw new ValidationError("Choose a conflict action only for an existing object");
    if (choice.action === "skip") return { object, status: "skipped" };

    if (choice.action === "duplicate") {
      // Derive a portable stable destination from the subject and archived content, independent of ZIP timestamps.
      const duplicateId =
        "imp-" + sha256(JSON.stringify([subjectId, contentRevision(object)])).slice(0, 32);
      const duplicate = { ...object, id: duplicateId };
      const prior = existing.get(duplicateId);
      if (prior) {
        if (equalContent(prior, duplicate)) return { object: prior, status: "identical" };
        throw new ConflictError(
          "A previously imported copy has changed. Preview it before importing again.",
        );
      }
      if (!current || revision(current) !== choice.revision || equalContent(current, object))
        throw new ConflictError(`Object "${object.id}" changed. Preview the archive again.`);
      return { object: duplicate, status: "duplicated" };
    }

    if (current && equalContent(current, object)) return { object: current, status: "identical" };
    if (choice.action === "replace") {
      if (!current || revision(current) !== choice.revision)
        throw new ConflictError(`Object "${object.id}" changed. Preview the archive again.`);
      if (current.id !== object.id || current.type !== object.type)
        throw new ValidationError(
          `Object "${object.id}" has a different ID spelling or type. Duplicate or skip it.`,
        );
      return { object, status: "replaced" };
    }
    if (current || choice.revision !== null)
      throw new ConflictError(
        `Object "${object.id}" needs a fresh preview and an explicit conflict choice.`,
      );
    return { object, status: "created" };
  });
}

/** An archive is planned completely before any of its object changes use the normal Store path. */
export async function applyArchiveImport(ctx: ArchiveContext, subjectId: string, input: Buffer) {
  const { store } = ctx;
  const { archive, header } = readImport(input);
  const include = header.includeSourceMaterial === true;
  if (archive.pluginObjects.length && !include)
    throw new ValidationError("Importing plugin data requires explicit consent");
  await preflightPlugins(ctx, archive);
  const { objects, materialById } = projectArchive(ctx, subjectId, archive, include);
  const plan = planImport(
    { ...archive, objects },
    header,
    subjectId,
    index(store.objects(subjectId)),
  );
  const choices = new Map(header.choices.map((choice) => [choice.id, choice]));
  const planPlugins = () =>
    archive.pluginObjects.map((object) => {
      const choice = choices.get(object.id);
      if (!choice) throw new ValidationError("Archive object has no preview entry");
      return {
        object,
        ...planPluginImport(subjectId, object, choice, pluginLookup(ctx, subjectId, object.type)),
      };
    });
  planPlugins();
  const touched = new Set<string>();
  for (const { object, status } of plan) {
    if (status === "identical" || status === "skipped") continue;
    const id = object.id.toLowerCase();
    if (touched.has(id))
      throw new ConflictError("Archive operations resolve to the same destination object");
    touched.add(id);
  }
  const requiredMaterial = new Set<string>();
  for (const { object, status } of plan) {
    if (status === "skipped") continue;
    for (const ref of object.sourceRefs) requiredMaterial.add(ref.sourceId);
    if (object.type === "image_occlusion") requiredMaterial.add(object.image.asset);
  }
  // Plugin rows are written atomically first; core objects then follow the normal Store path.
  const pluginResults = archive.pluginObjects.length
    ? ctx.db
        .transaction(() =>
          planPlugins().map((result) => {
            if (result.status === "created" || result.status === "duplicated")
              ctx.plugins.insertArchiveObject(subjectId, { ...result.object, id: result.id });
            return result;
          }),
        )
        .immediate()
    : [];
  const changedPlugins = new Map<string, string[]>();
  for (const { object, id, status } of pluginResults)
    if (status === "created" || status === "duplicated")
      changedPlugins.set(object.type, [...(changedPlugins.get(object.type) ?? []), id]);
  for (const [plugin, ids] of changedPlugins)
    ctx.bus.emit({
      kind: "plugin.event",
      workspaceId: subjectId,
      plugin,
      name: "objects_changed",
      data: ids,
    });
  for (const id of requiredMaterial) materialById.get(id)?.write();
  return {
    objects: [
      ...plan.map(({ object, status }, index) => {
        if (status === "created" || status === "duplicated") store.createObject(subjectId, object);
        if (status === "replaced") store.replaceObject(subjectId, object.id, object);
        return { sourceId: archive.objects[index]?.id ?? object.id, id: object.id, status };
      }),
      ...pluginResults.map(({ object, id, status }) => ({ sourceId: object.id, id, status })),
    ],
  };
}
