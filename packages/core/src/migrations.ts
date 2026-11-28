import type { z } from "zod";
import { formatZodError, ValidationError } from "./errors.js";
import { isObjectType } from "./object-types.js";
import { OBJECT_SCHEMAS, WorkspaceSchema, type LearningObject, type Workspace } from "./schemas.js";

export type FileDocument = Readonly<Record<string, unknown>>;
export type FileMigration = (document: FileDocument) => FileDocument;

export interface FileMigrationResult {
  document: FileDocument;
  fromVersion: number;
  schemaVersion: number;
}

export function readFileDocument(value: unknown): FileDocument {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new ValidationError("Expected an object document");
  }
  return value as FileDocument;
}

export function readSchemaVersion(document: FileDocument): number {
  if (!Object.hasOwn(document, "schemaVersion")) return 0;
  const version = document.schemaVersion;
  if (typeof version !== "number" || !Number.isSafeInteger(version) || version < 0) {
    throw new ValidationError("Invalid schemaVersion");
  }
  return version;
}

/**
 * Ordered, pure file migrations. Position N upgrades version N to N + 1. Transformations
 * receive a copy, and any untouched top-level fields are carried forward into the result.
 */
export function migrateFileDocument(
  value: unknown,
  migrations: readonly FileMigration[],
): FileMigrationResult {
  let document = readFileDocument(value);
  const fromVersion = readSchemaVersion(document);
  const schemaVersion = migrations.length;
  if (fromVersion > schemaVersion) {
    throw new ValidationError(
      `File schemaVersion ${fromVersion} is newer than supported version ${schemaVersion}. Update Mnemo.`,
    );
  }
  for (let version = fromVersion; version < schemaVersion; version++) {
    const migrate = migrations[version];
    if (!migrate) throw new ValidationError(`Missing file migration from version ${version}`);
    document = {
      ...document,
      ...migrate(structuredClone(document)),
      schemaVersion: version + 1,
    };
  }
  return { document, fromVersion, schemaVersion };
}

// The first migration adds version metadata to the existing object and subject formats.
export const OBJECT_FILE_MIGRATIONS: readonly FileMigration[] = [() => ({})];
export const SUBJECT_FILE_MIGRATIONS: readonly FileMigration[] = [() => ({})];

export interface ParsedFileDocument<T> extends FileMigrationResult {
  data: T;
}

type Issue = z.ZodError["issues"][number];

function extensionIssues(issues: readonly Issue[], parent: readonly PropertyKey[] = []) {
  const extensions: { path: PropertyKey[]; keys: string[] }[] = [];
  for (const issue of issues) {
    const path = [...parent, ...issue.path];
    if (issue.code === "unrecognized_keys") extensions.push({ path, keys: issue.keys });
    else if (issue.code === "invalid_union") {
      const extensionOnly = issue.errors.find(
        (branch) => branch.length && branch.every((error) => error.code === "unrecognized_keys"),
      );
      if (extensionOnly) {
        for (const error of extensionOnly) {
          if (error.code === "unrecognized_keys") {
            extensions.push({ path: [...path, ...error.path], keys: error.keys });
          }
        }
      }
    }
  }
  return extensions;
}

/** Validate the known fields with the same strict schemas as the API. Extra disk fields stay
 * in the original document, outside the API payload, so they can survive a write. */
function parseKnownFields<T>(schema: z.ZodType<T>, document: FileDocument): T {
  const known = Object.fromEntries(
    Object.entries(document).filter(([key]) => key !== "schemaVersion"),
  );
  const first = schema.safeParse(known);
  if (first.success) return first.data;
  const extensions = extensionIssues(first.error.issues);
  if (!extensions.length) throw new ValidationError(formatZodError(first.error));
  const projected = structuredClone(known);
  for (const { path, keys } of extensions) {
    const parent = path.reduce<unknown>(
      (value, key) =>
        value && typeof value === "object" && Object.hasOwn(value, key)
          ? (value as Record<PropertyKey, unknown>)[key]
          : undefined,
      projected,
    );
    if (parent && typeof parent === "object") {
      for (const key of keys) Reflect.deleteProperty(parent, key);
    }
  }
  const parsed = schema.safeParse(projected);
  if (!parsed.success) throw new ValidationError(formatZodError(parsed.error));
  return parsed.data;
}

export function parseObjectFileDocument(raw: unknown): ParsedFileDocument<LearningObject> {
  const migrated = migrateFileDocument(raw, OBJECT_FILE_MIGRATIONS);
  const { type } = migrated.document;
  if (!isObjectType(type)) throw new ValidationError("Invalid learning object type");
  return {
    ...migrated,
    data: parseKnownFields<LearningObject>(OBJECT_SCHEMAS[type], migrated.document),
  };
}

export function parseWorkspaceFileDocument(raw: unknown): ParsedFileDocument<Workspace> {
  const migrated = migrateFileDocument(raw, SUBJECT_FILE_MIGRATIONS);
  return { ...migrated, data: parseKnownFields(WorkspaceSchema, migrated.document) };
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function itemKey(item: unknown): string | undefined {
  if (!isRecord(item)) return undefined;
  if (typeof item.id === "string") return item.id;
  if (typeof item.sourceId === "string") {
    return JSON.stringify([item.sourceId, item.chunk, item.page]);
  }
  return undefined;
}

/** Merge unknown disk fields back into the updated document. Removed known fields stay
 * removed, and per-item extensions follow stable IDs even when a list is reordered. */
function preserveExtensions(disk: unknown, before: unknown, next: unknown): unknown {
  if (Array.isArray(disk) && Array.isArray(before) && Array.isArray(next)) {
    const diskById = new Map(disk.map((item: unknown) => [itemKey(item), item]));
    const beforeById = new Map(before.map((item: unknown) => [itemKey(item), item]));
    return next.map((item: unknown) => {
      const key = itemKey(item);
      return key ? preserveExtensions(diskById.get(key), beforeById.get(key), item) : item;
    });
  }
  if (!isRecord(disk) || !isRecord(before) || !isRecord(next)) return next;
  return {
    ...Object.fromEntries(Object.entries(disk).filter(([key]) => !Object.hasOwn(before, key))),
    ...Object.fromEntries(
      Object.entries(next).map(([key, value]) => [
        key,
        preserveExtensions(disk[key], before[key], value),
      ]),
    ),
  };
}

export function versionedFileDocument<T extends object>(
  value: T,
  migrations: readonly FileMigration[],
  previous?: ParsedFileDocument<T>,
): FileDocument {
  const document = previous ? preserveExtensions(previous.document, previous.data, value) : value;
  return { ...readFileDocument(document), schemaVersion: migrations.length };
}
