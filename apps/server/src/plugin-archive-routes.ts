import { createHash } from "node:crypto";
import {
  ConflictError,
  IdSchema,
  ValidationError,
  toStableJson,
  type PluginObject,
} from "@mnemo/core";
import {
  MNEMO_ARCHIVE_LIMITS,
  decodeMnemoArchive,
  encodeMnemoArchive,
  type MnemoArchivePluginObject,
} from "@mnemo/export";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import {
  ARCHIVE_IMPORT_BODY_BYTES,
  ARCHIVE_IMPORT_TYPE,
  readArchiveImportEnvelope,
} from "./archive-import.js";
import { ARCHIVE_TYPE, sendArchive } from "./archive-routes.js";
import type { AppContext } from "./context.js";
import { parse } from "./http.js";

const SubjectParams = z.object({ subjectId: IdSchema });
const ObjectParams = SubjectParams.extend({
  name: z.string().min(1).max(80),
  id: z.uuid(),
});
const Consent = z.strictObject({ includeSourceMaterial: z.literal(true) });
const Digest = z.string().regex(/^[a-f0-9]{64}$/);
const Import = Consent.extend({
  archiveDigest: Digest,
  choices: z.tuple([
    z.strictObject({
      id: z.uuid(),
      revision: Digest.nullable(),
      action: z.enum(["duplicate", "skip", "replace"]).optional(),
    }),
  ]),
});
type Choice = z.output<typeof Import>["choices"][0];

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");
const revision = ({ id, type, title, data }: PluginObject) =>
  sha256(toStableJson({ id, type, title, data }));

function duplicateId(subjectId: string, object: MnemoArchivePluginObject): string {
  const hex = sha256(toStableJson([subjectId, object]));
  // Stable RFC 9562 version 8 UUID derived from the archived content and destination.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

function decodeObject(bytes: Buffer): MnemoArchivePluginObject {
  const { manifest, objects, pluginObjects, sources, assets } = decodeMnemoArchive(bytes);
  const [object] = pluginObjects;
  if (
    manifest.kind !== "object" ||
    !object ||
    pluginObjects.length !== 1 ||
    objects.length ||
    sources.length ||
    assets.length
  )
    throw new ValidationError("Send an archive containing a single plugin object");
  return object;
}

function planImport(
  subjectId: string,
  object: MnemoArchivePluginObject,
  choice: Choice,
  lookup: (id: string) => PluginObject | undefined,
) {
  if (choice.action === "replace")
    throw new ValidationError("Plugin objects support Duplicate or Skip when there is a conflict");
  if (choice.action && choice.revision === null)
    throw new ValidationError("Choose an action for an existing object conflict");
  if (choice.action === "skip") return { id: object.id, status: "skipped" } as const;

  const existing = lookup(object.id);
  if (choice.action === "duplicate") {
    const id = duplicateId(subjectId, object);
    const previousCopy = lookup(id);
    if (previousCopy) {
      if (revision(previousCopy) === revision({ ...object, id }))
        return { id, status: "identical" } as const;
      throw new ConflictError("The previously imported copy has changed");
    }
    if (
      !existing ||
      revision(existing) !== choice.revision ||
      revision(existing) === revision(object)
    )
      throw new ConflictError("The object changed. Preview the archive again.");
    return { id, status: "duplicated" } as const;
  }
  if (existing && revision(existing) === revision(object))
    return { id: existing.id, status: "identical" } as const;
  if (existing || choice.revision !== null)
    throw new ConflictError("Preview the archive and choose Duplicate or Skip for the conflict");
  return { id: object.id, status: "created" } as const;
}

/** Archive endpoints for data owned by an independently installed plugin. */
export function registerPluginArchiveRoutes(api: FastifyInstance, ctx: AppContext): void {
  const { db, plugins, store } = ctx;
  const base = "/subjects/:subjectId";
  api.post(`${base}/plugins/:name/objects/:id/archive.mnemo`, async (req, reply) => {
    parse(Consent, req.body);
    const { subjectId, name, id } = parse(ObjectParams, req.params);
    store.getWorkspace(subjectId);
    const object = plugins.archiveObject(subjectId, name, id);
    const bytes = encodeMnemoArchive({
      kind: "object",
      title: object.title,
      objects: [],
      pluginObjects: [object],
      includeSourceMaterial: true,
    });
    await plugins.validateArchiveObject(object);
    return sendArchive(reply, bytes, object.title);
  });

  api.post(
    `${base}/plugin-archive/preview`,
    { bodyLimit: MNEMO_ARCHIVE_LIMITS.archiveBytes },
    async (req, reply) => {
      parse(z.strictObject({ includeSourceMaterial: z.literal("true") }), req.query);
      if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== ARCHIVE_TYPE)
        return reply.code(415).send({ error: "Send the .mnemo archive as raw bytes" });
      if (!Buffer.isBuffer(req.body))
        throw new ValidationError("Send the .mnemo archive as raw bytes");
      const { subjectId } = parse(SubjectParams, req.params);
      store.getWorkspace(subjectId);
      const object = decodeObject(req.body);
      await plugins.validateArchiveObject(object);
      store.getWorkspace(subjectId);
      const { id, title, type, version } = object;
      const existing = plugins.findArchiveObject(subjectId, type, id);
      const currentRevision = existing ? revision(existing) : null;
      return reply.header("cache-control", "no-store").send({
        archiveDigest: sha256(req.body),
        objects: [
          {
            id,
            title,
            type,
            version,
            revision: currentRevision,
            status: !existing
              ? "new"
              : currentRevision === revision(object)
                ? "identical"
                : "conflict",
            ...(existing ? { existing: { id: existing.id, title: existing.title, type } } : {}),
          },
        ],
      });
    },
  );

  api.post(
    `${base}/plugin-archive/import`,
    { bodyLimit: ARCHIVE_IMPORT_BODY_BYTES },
    async (req, reply) => {
      if (req.headers["content-type"]?.split(";")[0]?.trim().toLowerCase() !== ARCHIVE_IMPORT_TYPE)
        return reply.code(415).send({ error: "Send a Mnemo import envelope" });
      if (!Buffer.isBuffer(req.body)) throw new ValidationError("Send a Mnemo import envelope");
      const { subjectId } = parse(SubjectParams, req.params);
      store.getWorkspace(subjectId);
      const { zip, header } = readArchiveImportEnvelope(req.body, Import);
      const object = decodeObject(zip);
      const [choice] = header.choices;
      if (choice.id !== object.id)
        throw new ValidationError("The import choice must match the archived plugin object");
      await plugins.validateArchiveObject(object);
      const result = db
        .transaction(() => {
          store.getWorkspace(subjectId);
          const result = planImport(subjectId, object, choice, (id) =>
            plugins.findArchiveObject(subjectId, object.type, id),
          );
          if (result.status === "created" || result.status === "duplicated")
            plugins.insertArchiveObject(subjectId, { ...object, id: result.id });
          return result;
        })
        .immediate();
      if (result.status === "created" || result.status === "duplicated")
        ctx.bus.emit({
          kind: "plugin.event",
          workspaceId: subjectId,
          plugin: object.type,
          name: "objects_changed",
          data: [result.id],
        });
      return reply.header("cache-control", "no-store").send({
        objects: [{ sourceId: object.id, ...result }],
      });
    },
  );
}
