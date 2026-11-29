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
import type { Store } from "./storage/store.js";

export const ARCHIVE_IMPORT_TYPE = "application/vnd.mnemo-import";
export const ARCHIVE_IMPORT_HEADER_BYTES = 256 * 1024;
export const ARCHIVE_IMPORT_BODY_BYTES =
  4 + ARCHIVE_IMPORT_HEADER_BYTES + MNEMO_ARCHIVE_LIMITS.archiveBytes;

const Digest = z.string().regex(/^[0-9a-f]{64}$/);
const ImportHeader = z.strictObject({
  archiveDigest: Digest,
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

function supportsApply(archive: DecodedMnemoArchive): boolean {
  return archive.sources.length === 0 && archive.assets.length === 0;
}

export function archivePreview(store: Store, subjectId: string, input: Uint8Array) {
  const existing = index(store.objects(subjectId));
  const archive = decodeMnemoArchive(input);
  return {
    archiveDigest: sha256(input),
    canApply: supportsApply(archive),
    manifest: archive.manifest,
    objects: archive.objects.map((object) => {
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
  };
}

function readImport(input: Buffer): { archive: DecodedMnemoArchive; header: ImportHeader } {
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
  const header = parse(ImportHeader, raw);
  const zip = input.subarray(offset);
  if (header.archiveDigest !== sha256(zip))
    throw new ConflictError(
      "The archive bytes changed. Preview the current archive before importing.",
    );
  return { archive: decodeMnemoArchive(zip), header };
}

function planImport(
  archive: DecodedMnemoArchive,
  header: ImportHeader,
  subjectId: string,
  existing: Map<string, LearningObject>,
): ImportPlan[] {
  if (!supportsApply(archive))
    throw new ValidationError(
      "This importer supports archives without bundled sources or images. Export without source material and try again.",
    );

  const choices = new Map(header.choices.map((choice) => [choice.id, choice]));
  if (
    choices.size !== header.choices.length ||
    choices.size !== archive.objects.length ||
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
export function applyArchiveImport(store: Store, subjectId: string, input: Buffer) {
  const { archive, header } = readImport(input);
  const plan = planImport(archive, header, subjectId, index(store.objects(subjectId)));
  const touched = new Set<string>();
  for (const { object, status } of plan) {
    if (status === "identical" || status === "skipped") continue;
    const id = object.id.toLowerCase();
    if (touched.has(id))
      throw new ConflictError("Archive operations resolve to the same destination object");
    touched.add(id);
  }
  return {
    objects: plan.map(({ object, status }, index) => {
      if (status === "created" || status === "duplicated") store.createObject(subjectId, object);
      if (status === "replaced") store.replaceObject(subjectId, object.id, object);
      return { sourceId: archive.objects[index]?.id ?? object.id, id: object.id, status };
    }),
  };
}
