import {
  ConflictError,
  parseObjectFileDocument,
  parseWorkspaceFileDocument,
  toStableJson,
  versionedFileDocument,
  type FileDocument,
  type FileMigration,
  type ParsedFileDocument,
} from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { isInside, isTempFile, readFileOrNull, writeFileAtomic } from "./fs-utils.js";

export const WORKSPACE_FILE = "workspace.json";
export const OBJECTS_DIR = "objects";

interface RenamePlan {
  file: string;
  original: string;
  next: string;
}

function statOrNull(file: string): fs.Stats | null {
  return fs.lstatSync(file, { throwIfNoEntry: false }) ?? null;
}

function children(directory: string): fs.Dirent[] {
  if (!statOrNull(directory)?.isDirectory()) return [];
  return fs.readdirSync(directory, { withFileTypes: true });
}

export function readManagedFile(file: string): string | null {
  const stat = statOrNull(file);
  if (!stat) return null;
  if (!stat.isFile()) throw new ConflictError("Learning data must use regular files");
  return readFileOrNull(file);
}

function planFile(file: string, workspace: boolean): RenamePlan | null {
  if (!statOrNull(file)?.isFile()) return null;
  const raw = readManagedFile(file);
  if (raw === null) return null;
  try {
    const document = JSON.parse(raw) as unknown;
    const result = workspace
      ? parseWorkspaceFileDocument(document)
      : parseObjectFileDocument(document);
    if (!workspace && path.basename(file, ".json") !== result.data.id) return null;
    return result.fromVersion < result.schemaVersion
      ? { file, original: raw, next: toStableJson(result.document) }
      : null;
  } catch {
    // Invalid or future-version files are reported by Store and kept unchanged.
    return null;
  }
}

/** Plan against an immutable set of bytes so a concurrent external edit is never overwritten. */
export function planFileMigrations(
  root: string,
  changed = root,
  legacyMetadata = true,
): RenamePlan[] {
  if (!isInside(root, changed) || !statOrNull(root)?.isDirectory()) return [];
  const [slug, second, name] = path.relative(root, changed).split(path.sep);
  if (slug?.startsWith(".") || (second && second !== WORKSPACE_FILE && second !== OBJECTS_DIR))
    return [];
  const workspaces = slug
    ? [slug]
    : children(root)
        .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
        .map((entry) => entry.name);
  const plans: RenamePlan[] = [];
  for (const workspace of workspaces) {
    const directory = path.join(root, workspace);
    if (!statOrNull(directory)?.isDirectory()) continue;
    if (legacyMetadata && second !== OBJECTS_DIR) {
      const plan = planFile(path.join(directory, WORKSPACE_FILE), true);
      if (plan) plans.push(plan);
    }
    if (second === WORKSPACE_FILE) continue;
    const objects = path.join(directory, OBJECTS_DIR);
    if (!statOrNull(objects)?.isDirectory()) continue;
    const names = name
      ? [name]
      : children(objects)
          .filter((entry) => entry.isFile())
          .map((entry) => entry.name);
    for (const name of names) {
      if (!name.endsWith(".json") || isTempFile(name)) continue;
      const plan = planFile(path.join(objects, name), false);
      if (plan) plans.push(plan);
    }
  }
  return plans;
}

export function applyFileMigrations(root: string, plans: readonly RenamePlan[]): void {
  for (const { file, original, next } of plans) {
    if (!statOrNull(file)?.isFile() || !isInside(fs.realpathSync(root), fs.realpathSync(file)))
      continue;
    if (readManagedFile(file) === original) writeFileAtomic(file, next);
  }
}

/** Guard against overwriting an unseen external edit, invalid file or unbacked legacy file. */
export function prepareVersionedFile<T extends object>(
  file: string,
  value: T | null,
  migrations: readonly FileMigration[],
  parse: (raw: unknown) => ParsedFileDocument<T>,
  expected?: T,
): { before: FileDocument | null; after: FileDocument | null } {
  const raw = readManagedFile(file);
  if (!expected && raw === null) {
    return {
      before: null,
      after: value === null ? null : versionedFileDocument(value, migrations),
    };
  }
  if (expected && raw !== null) {
    try {
      const previous = parse(JSON.parse(raw));
      if (
        previous.fromVersion === previous.schemaVersion &&
        toStableJson(previous.data) === toStableJson(expected)
      ) {
        return {
          before: previous.document,
          after: value === null ? null : versionedFileDocument(value, migrations, previous),
        };
      }
    } catch (error) {
      if (
        !(error instanceof Error) ||
        (error.name !== "SyntaxError" && error.name !== "ValidationError")
      )
        throw error;
    }
  }
  throw new ConflictError("The file changed on disk. Reload before editing.");
}

export function writeVersionedFile<T extends object>(
  file: string,
  value: T,
  migrations: readonly FileMigration[],
  parse: (raw: unknown) => ParsedFileDocument<T>,
  expected?: T,
): void {
  const { after } = prepareVersionedFile(file, value, migrations, parse, expected);
  writeFileAtomic(file, toStableJson(after));
}
