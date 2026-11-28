import { ValidationError } from "./errors.js";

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
