import {
  IdSchema,
  NotFoundError,
  SourceChunksSchema,
  SourceMetaSchema,
  ValidationError,
  type LearningObject,
} from "@mnemo/core";
import {
  MNEMO_ARCHIVE_LIMITS,
  encodeMnemoArchive,
  type MnemoArchiveAsset,
  type MnemoArchiveSource,
} from "@mnemo/export";
import type { FastifyInstance, FastifyReply } from "fastify";
import fs from "node:fs";
import { z } from "zod";
import {
  ARCHIVE_IMPORT_BODY_BYTES,
  ARCHIVE_IMPORT_TYPE,
  applyArchiveImport,
  archivePreview,
} from "./archive-import.js";
import type { AppContext } from "./context.js";
import { parse } from "./http.js";
import { safeJoin } from "./storage/fs-utils.js";

export const ARCHIVE_TYPE = "application/vnd.mnemo+zip";
const SubjectParams = z.object({ subjectId: IdSchema });
const ObjectParams = SubjectParams.extend({ objectId: IdSchema.optional() });
const ExplicitConsent = z.strictObject({ includeSourceMaterial: z.literal(true) });
/** Plugin data is opaque, so a subject archive includes it only with a second explicit opt-in. */
const SubjectConsent = ExplicitConsent.extend({ includePluginData: z.literal(true).optional() });
const EmptyQuery = z.strictObject({});
const SOURCE_INTERNAL = new Set(["source.json", "chunks.json", "extracted.md"]);
const META_BYTES = 64 * 1024;
const textDecoder = new TextDecoder("utf-8", { fatal: true });

/** Only managed regular files inside this subject are eligible for an archive. */
function shareReader(root: string) {
  let remaining = MNEMO_ARCHIVE_LIMITS.expandedBytes;
  return (
    parts: string[],
    maxBytes: number = MNEMO_ARCHIVE_LIMITS.entryBytes,
  ): Buffer | undefined => {
    const rootInfo = fs.lstatSync(root, { throwIfNoEntry: false });
    if (!rootInfo?.isDirectory()) throw new ValidationError("Subject data is unavailable");
    let file = root;
    for (const [index, part] of parts.entries()) {
      file = safeJoin(file, part);
      const info = fs.lstatSync(file, { throwIfNoEntry: false });
      if (!info) return undefined;
      const expectedType = index === parts.length - 1 ? info.isFile() : info.isDirectory();
      if (!expectedType)
        throw new ValidationError("Archive source or image is not a regular managed file");
    }
    const descriptor = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
    try {
      const info = fs.fstatSync(descriptor);
      if (!info.isFile())
        throw new ValidationError("Archive source or image is not a regular managed file");
      if (info.size > Math.min(maxBytes, remaining))
        throw new ValidationError("Archive source material exceeds the size limit");
      const bytes = Buffer.alloc(info.size);
      let cursor = 0;
      while (cursor < bytes.length) {
        const n = fs.readSync(descriptor, bytes, cursor, bytes.length - cursor, cursor);
        if (!n) throw new ValidationError("Archive source changed while being read");
        cursor += n;
      }
      if (fs.fstatSync(descriptor).size !== info.size)
        throw new ValidationError("Archive source changed while being read");
      remaining -= bytes.length;
      return bytes;
    } finally {
      fs.closeSync(descriptor);
    }
  };
}

function json(data: Uint8Array | undefined): unknown {
  if (!data) return undefined;
  try {
    return JSON.parse(textDecoder.decode(data)) as unknown;
  } catch {
    throw new ValidationError("Archive source metadata is invalid");
  }
}

function collectReferences(
  ctx: AppContext,
  subjectId: string,
  objects: LearningObject[],
  include: boolean,
) {
  const read = shareReader(ctx.store.workspaceDir(subjectId));
  const linked = new Set(
    objects.flatMap(({ sourceRefs }) => sourceRefs.map(({ sourceId }) => sourceId)),
  );
  const sourceTitles: { id: string; title: string }[] = [];
  const sources: MnemoArchiveSource[] = [];
  const assets: MnemoArchiveAsset[] = [];
  for (const id of linked) {
    const prefix = ["sources", id];
    const raw = read([...prefix, "source.json"], META_BYTES);
    if (!raw) continue;
    const meta = SourceMetaSchema.safeParse(json(raw));
    if (!meta.success || meta.data.id !== id)
      throw new ValidationError("Archive source metadata is invalid");
    sourceTitles.push({ id, title: meta.data.title });
    if (!include) continue;
    const chunks = SourceChunksSchema.safeParse(json(read([...prefix, "chunks.json"])));
    const extracted = read([...prefix, "extracted.md"]);
    if (!chunks.success || !extracted)
      throw new ValidationError("Referenced source material is incomplete");
    let markdown: string;
    try {
      markdown = textDecoder.decode(extracted);
    } catch {
      throw new ValidationError("Referenced source text is invalid");
    }
    const name = meta.data.file;
    if (
      name &&
      (name === "." ||
        name === ".." ||
        /[\\/:]/.test(name) ||
        SOURCE_INTERNAL.has(name.toLowerCase()))
    )
      throw new ValidationError("Referenced source has an unsafe original file name");
    const original = name ? read([...prefix, name]) : undefined;
    sources.push({
      meta: meta.data,
      chunks: chunks.data,
      markdown,
      ...(original ? { original } : {}),
    });
  }
  if (include) {
    const linkedAssets = new Set(
      objects.flatMap((object) => (object.type === "image_occlusion" ? [object.image.asset] : [])),
    );
    for (const name of linkedAssets) {
      const bytes = read(["assets", name]);
      if (bytes) assets.push({ name, bytes });
    }
  }
  return { sourceTitles, sources, assets };
}

export function sendArchive(reply: FastifyReply, archive: Uint8Array, title: string) {
  const safe = Buffer.from(
    title
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
      .trim()
      .slice(0, 100) || "Mnemo",
  ).toString();
  const ascii = safe.replace(/[^\x20-\x7e]/g, "_");
  return reply
    .type(ARCHIVE_TYPE)
    .header(
      "content-disposition",
      `attachment; filename="${ascii}.mnemo"; filename*=UTF-8''${encodeURIComponent(safe)}.mnemo`,
    )
    .header("cache-control", "no-store")
    .header("x-content-type-options", "nosniff")
    .header("cross-origin-resource-policy", "same-origin")
    .send(Buffer.from(archive));
}

export function registerArchiveRoutes(api: FastifyInstance, ctx: AppContext): void {
  api.addContentTypeParser(
    ARCHIVE_TYPE,
    { parseAs: "buffer", bodyLimit: MNEMO_ARCHIVE_LIMITS.archiveBytes },
    (_req, body, done) => done(null, body),
  );

  api.addContentTypeParser(
    ARCHIVE_IMPORT_TYPE,
    { parseAs: "buffer", bodyLimit: ARCHIVE_IMPORT_BODY_BYTES },
    (_req, body, done) => done(null, body),
  );

  const download = async (
    reply: FastifyReply,
    params: unknown,
    include: boolean,
    withPlugins = false,
  ) => {
    const { subjectId, objectId } = parse(ObjectParams, params);
    if (withPlugins && objectId)
      throw new ValidationError("Plugin data can only be added to subject archives");
    const subject = ctx.store.getWorkspace(subjectId);
    const objects = objectId
      ? [ctx.store.getObject(subjectId, objectId)]
      : ctx.store.objects(subjectId);
    const title = objects.length === 1 && objectId ? objects[0]?.title : subject.name;
    if (!title) throw new NotFoundError("Archive object not found");
    const references = collectReferences(ctx, subjectId, objects, include);
    // Only object data and the exact plugin version: never plugin files, permissions or reviews.
    const pluginObjects = withPlugins ? ctx.plugins.archiveObjects(subjectId) : [];
    for (const object of pluginObjects) await ctx.plugins.validateArchiveObject(object);
    return sendArchive(
      reply,
      encodeMnemoArchive({
        kind: objectId ? "object" : "subject",
        title,
        objects,
        ...(pluginObjects.length ? { pluginObjects } : {}),
        ...references,
        ...(include ? { includeSourceMaterial: true } : {}),
      }),
      title,
    );
  };

  for (const route of [
    "/subjects/:subjectId/archive.mnemo",
    "/subjects/:subjectId/objects/:objectId/archive.mnemo",
  ]) {
    api.get(route, (req, reply) => {
      parse(EmptyQuery, req.query);
      return download(reply, req.params, false);
    });
    api.post(route, (req, reply) => {
      const consent = parse(SubjectConsent, req.body);
      return download(reply, req.params, true, consent.includePluginData === true);
    });
  }

  api.post(
    "/subjects/:subjectId/archive/preview",
    {
      bodyLimit: MNEMO_ARCHIVE_LIMITS.archiveBytes,
      onRequest(req, reply, done) {
        const type = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
        if (type !== ARCHIVE_TYPE && type !== "application/octet-stream") {
          void reply.code(415).send({ error: "Send the .mnemo archive as raw bytes" });
          return;
        }
        done();
      },
    },
    async (req, reply) => {
      const { subjectId } = parse(SubjectParams, req.params);
      if (!Buffer.isBuffer(req.body))
        throw new ValidationError("Send the .mnemo archive as raw bytes");
      return reply
        .header("cache-control", "no-store")
        .send(
          await archivePreview(
            ctx,
            subjectId,
            req.body,
            parse(
              z.strictObject({ includeSourceMaterial: z.literal("true").optional() }),
              req.query,
            ).includeSourceMaterial === "true",
          ),
        );
    },
  );
  api.post(
    "/subjects/:subjectId/archive/import",
    {
      bodyLimit: ARCHIVE_IMPORT_BODY_BYTES,
      onRequest(req, reply, done) {
        const type = req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase();
        if (type !== ARCHIVE_IMPORT_TYPE) {
          void reply.code(415).send({ error: "Send a Mnemo import envelope" });
          return;
        }
        done();
      },
    },
    async (req, reply) => {
      const { subjectId } = parse(SubjectParams, req.params);
      if (!Buffer.isBuffer(req.body)) throw new ValidationError("Send a Mnemo import envelope");
      return reply
        .header("cache-control", "no-store")
        .send(await applyArchiveImport(ctx, subjectId, req.body));
    },
  );
}
