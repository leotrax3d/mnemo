import { createHash } from "node:crypto";
import { IdSchema, ValidationError } from "@mnemo/core";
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
import { planPluginImport, pluginPreviewRow } from "./plugin-archive-plan.js";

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
const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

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
      return reply.header("cache-control", "no-store").send({
        archiveDigest: sha256(req.body),
        objects: [
          pluginPreviewRow(object, (id) => plugins.findArchiveObject(subjectId, object.type, id)),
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
          const result = planPluginImport(subjectId, object, choice, (id) =>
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
