import {
  ConflictError,
  IdSchema,
  emptySubjectStructure,
  newId,
  parseSubjectStructure,
  parseWorkspaceFileDocument,
  toStableJson,
  type SubjectStructure,
} from "@mnemo/core";
import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import type { BackupStore } from "../backup.js";
import { readManagedFile, WORKSPACE_FILE } from "./file-migrations.js";
import { safeJoin, writeFileAtomic } from "./fs-utils.js";

export const LEGACY_WORKSPACES_DIR = "workspaces";
export const SUBJECTS_DIR = "subjects";
export const SUBJECT_FILE = "subject.json";
export const SUBJECT_STRUCTURE_FILE = "structure.json";
const JOURNAL_FILE = ".workspace-to-subject.json";
const MIGRATION_GROUP_NAME = "Imported subjects";

const sha = z.string().regex(/^[a-f0-9]{64}$/);
const iconName = z.string().regex(/^[a-z][a-z0-9-]{0,63}$/);
const slug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/);
const moveSchema = z.strictObject({
  slug,
  id: IdSchema,
  sourceHash: sha,
  destinationHash: sha,
});
const journalSchema = z.strictObject({
  version: z.literal(1),
  groupId: IdSchema,
  moves: z.array(moveSchema).min(1).max(10_000),
  previousStructureHash: sha.nullable(),
  structure: z.unknown(),
});

interface SubjectMigrationJournal extends Omit<z.output<typeof journalSchema>, "structure"> {
  structure: SubjectStructure;
}

type Move = z.output<typeof moveSchema>;

function digest(content: string): string {
  return createHash("sha256").update(content).digest("hex");
}

function directoryExists(directory: string): boolean {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory()) throw new ConflictError("Subject migration needs regular directories");
  return true;
}

function readRequired(file: string): string {
  const content = readManagedFile(file);
  if (content === null) throw new ConflictError("A file needed for subject migration is missing");
  return content;
}

function unoccupiedGroupIds(structure: SubjectStructure): Set<string> {
  const ids = new Set<string>();
  const entries = [...structure.groups];
  for (const group of entries) {
    ids.add(group.id);
    for (const child of group.children) {
      if (child.kind === "group") entries.push(child);
      else throw new ConflictError("Existing subject references have no destination folders");
    }
  }
  return ids;
}

function subjectDocument(source: string, groupId: string): { id: string; content: string } {
  const { data, document } = parseWorkspaceFileDocument(JSON.parse(source));
  const parsedIcon = iconName.safeParse(document.icon);
  const icon = parsedIcon.success ? parsedIcon.data : "book-open";
  const metadata: Record<string, unknown> = {
    ...document,
    ...data,
    groupId,
    icon,
    schemaVersion: 2,
  };
  const conflicts = Object.fromEntries(
    ["groupId", "icon"]
      .filter((key) => Object.hasOwn(document, key) && document[key] !== metadata[key])
      .map((key) => [key, document[key]]),
  );
  if (Object.keys(conflicts).length) {
    let name = "legacyFields";
    for (let i = 1; Object.hasOwn(metadata, name); i++) name = `legacyFields${i}`;
    metadata[name] = conflicts;
  }
  return { id: data.id, content: toStableJson(metadata) };
}

function readJournal(raw: string): SubjectMigrationJournal {
  const journal = journalSchema.parse(JSON.parse(raw));
  const structure = parseSubjectStructure(journal.structure);
  const group = structure.groups.find(({ id }) => id === journal.groupId);
  const ids = journal.moves.map((move) => move.id);
  if (
    !group ||
    new Set(ids).size !== ids.length ||
    new Set(journal.moves.map((move) => move.slug)).size !== journal.moves.length ||
    group.children.length !== ids.length ||
    group.children.some((child, index) => child.kind !== "subject" || child.id !== ids[index])
  ) {
    throw new ConflictError("Subject migration journal does not match the destination structure");
  }
  return { ...journal, structure };
}

function plan(root: string, from: string, to: string): SubjectMigrationJournal | null {
  if (!directoryExists(from)) return null;
  const legacy = fs
    .readdirSync(from, { withFileTypes: true })
    .filter(
      (entry) => !entry.name.startsWith(".") && (entry.isDirectory() || entry.isSymbolicLink()),
    )
    .sort((a, b) => a.name.localeCompare(b.name));
  if (!legacy.length) return null;
  if (directoryExists(to) && fs.readdirSync(to).length) {
    throw new ConflictError("The subjects folder already contains data. Review before migrating.");
  }
  const rawStructure = readManagedFile(path.join(root, SUBJECT_STRUCTURE_FILE));
  const previous =
    rawStructure === null
      ? emptySubjectStructure()
      : parseSubjectStructure(JSON.parse(rawStructure));
  const used = unoccupiedGroupIds(previous);
  let groupId = newId();
  while (used.has(groupId)) groupId = newId();
  used.add(groupId);
  const moves = legacy.map((entry): Move => {
    if (!entry.isDirectory() || !slug.safeParse(entry.name).success)
      throw new ConflictError("A legacy subject folder has a link or unsupported slug");
    const directory = safeJoin(from, entry.name);
    if (!directoryExists(directory)) throw new ConflictError("A legacy subject folder changed");
    if (fs.lstatSync(path.join(directory, SUBJECT_FILE), { throwIfNoEntry: false }))
      throw new ConflictError("A legacy subject folder already contains subject.json");
    const source = readRequired(path.join(directory, WORKSPACE_FILE));
    const { id, content } = subjectDocument(source, groupId);
    if (used.has(id))
      throw new ConflictError("Duplicate subject ID in legacy folders or structure");
    used.add(id);
    return { slug: entry.name, id, sourceHash: digest(source), destinationHash: digest(content) };
  });
  const structure = parseSubjectStructure({
    ...previous,
    groups: [
      ...previous.groups,
      {
        kind: "group",
        id: groupId,
        name: MIGRATION_GROUP_NAME,
        children: moves.map(({ id }) => ({ kind: "subject", id })),
      },
    ],
  });
  return readJournal(
    JSON.stringify({
      version: 1,
      groupId,
      moves,
      previousStructureHash: rawStructure === null ? null : digest(rawStructure),
      structure,
    }),
  );
}

/** Publish a complete journal without replacing a concurrent migration's journal. */
function publish(file: string, value: SubjectMigrationJournal): void {
  const temporary = `${file}.${randomUUID()}.tmp`;
  try {
    writeFileAtomic(temporary, toStableJson(value));
    try {
      fs.linkSync(temporary, file);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== "EEXIST") throw error;
    }
  } finally {
    fs.rmSync(temporary, { force: true });
  }
}

function verifyPlannedMove(move: Move, source: string): void {
  if (digest(source) !== move.sourceHash)
    throw new ConflictError(
      "Legacy subject metadata changed after planning. Restore or review the migration.",
    );
}

function verifyPlannedFolders(source: string, destination: string, moves: readonly Move[]): void {
  const slugs = new Set(moves.map((move) => move.slug));
  for (const root of [source, destination]) {
    if (!directoryExists(root)) continue;
    const unexpected = fs
      .readdirSync(root, { withFileTypes: true })
      .some(
        (entry) =>
          !entry.name.startsWith(".") &&
          (entry.isDirectory() || entry.isSymbolicLink()) &&
          !slugs.has(entry.name),
      );
    if (unexpected) throw new ConflictError("Subject directories changed after migration planning");
  }
}

function executeMove(from: string, to: string, plan: Move, groupId: string): void {
  const sourceDir = safeJoin(from, plan.slug);
  const destinationDir = safeJoin(to, plan.slug);
  const oldExists = directoryExists(sourceDir);
  const newExists = directoryExists(destinationDir);
  if (oldExists === newExists)
    throw new ConflictError(
      "A subject directory is missing or exists on both sides of the migration",
    );
  if (oldExists) {
    verifyPlannedMove(plan, readRequired(path.join(sourceDir, WORKSPACE_FILE)));
    fs.renameSync(sourceDir, destinationDir);
  }
  const oldFile = path.join(destinationDir, WORKSPACE_FILE);
  const newFile = path.join(destinationDir, SUBJECT_FILE);
  const written = readManagedFile(newFile);
  const legacy = readManagedFile(oldFile);
  if (written === null) {
    if (legacy === null) throw new ConflictError("Moved subject metadata is missing");
    verifyPlannedMove(plan, legacy);
    const { id, content } = subjectDocument(legacy, groupId);
    if (id !== plan.id || digest(content) !== plan.destinationHash)
      throw new ConflictError("Moved subject metadata differs from the migration plan");
    writeFileAtomic(newFile, content);
  } else if (digest(written) !== plan.destinationHash) {
    throw new ConflictError("Destination subject metadata differs from the migration plan");
  }
  if (legacy !== null) {
    verifyPlannedMove(plan, legacy);
    fs.unlinkSync(oldFile);
  }
}

/** Offline startup step for the subject cutover. Take the snapshot and journal before the
 * first rename. Every directory move and metadata write can be resumed after a process exit.
 * The caller must finish this step before opening the Store or serving writes. */
export async function migrateLegacySubjects(
  dataRoot: string,
  backups: Pick<BackupStore, "create">,
): Promise<SubjectStructure | null> {
  const root = path.resolve(dataRoot);
  const source = path.join(root, LEGACY_WORKSPACES_DIR);
  const destination = path.join(root, SUBJECTS_DIR);
  const journalFile = path.join(root, JOURNAL_FILE);
  let raw = readManagedFile(journalFile);
  if (raw === null) {
    const planned = plan(root, source, destination);
    if (!planned) return null;
    await backups.create("before-migration");
    publish(journalFile, planned);
    raw = readManagedFile(journalFile);
    if (raw === null) throw new ConflictError("Could not publish the subject migration journal");
  }
  const journal = readJournal(raw);
  const structureFile = path.join(root, SUBJECT_STRUCTURE_FILE);
  const intended = toStableJson(journal.structure);
  const current = readManagedFile(structureFile);
  if (
    current !== intended &&
    (current === null ? null : digest(current)) !== journal.previousStructureHash
  ) {
    throw new ConflictError("Subject structure changed during migration");
  }
  verifyPlannedFolders(source, destination, journal.moves);
  if (!directoryExists(destination)) fs.mkdirSync(destination);
  for (const move of journal.moves) executeMove(source, destination, move, journal.groupId);
  verifyPlannedFolders(source, destination, journal.moves);
  if (current !== intended) writeFileAtomic(structureFile, intended);
  fs.unlinkSync(journalFile);
  return journal.structure;
}
