import {
  ConflictError,
  IdSchema,
  NotFoundError,
  SubjectMetadataSchema,
  appendSubject,
  appendSubjectGroup,
  emptySubjectStructure,
  findSubjectGroup,
  moveStructureEntry,
  newId,
  parseOrThrow,
  parseSubjectStructure,
  removeStructureEntry,
  renameSubjectGroup,
  subjectParentId,
  toStableJson,
  type SubjectDto,
  type SubjectMetadata,
  type SubjectStructure,
  type Workspace,
} from "@mnemo/core";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { readManagedFile } from "./file-migrations.js";
import { safeJoin, writeFileAtomic } from "./fs-utils.js";
import { SUBJECT_FILE, SUBJECT_STRUCTURE_FILE, SUBJECTS_DIR } from "./subject-migration.js";

const OPERATION_FILE = ".subject-operation.json";
const TRASH = ".trash";
const DEFAULT_ICON = "book-open";
const subjectSlug = z.string().regex(/^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/);
const hash = z.string().regex(/^[a-f0-9]{64}$/);
const journalActionSchema = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("write-subject"),
    slug: subjectSlug,
    previous: hash.nullable(),
    metadata: SubjectMetadataSchema,
  }),
  z.strictObject({
    kind: z.literal("trash-subject"),
    slug: subjectSlug,
    id: IdSchema,
    metadata: hash,
    trashName: z.string().regex(/^[a-z0-9][a-zA-Z0-9_.-]{0,150}$/),
  }),
]);
const journalSchema = z.strictObject({
  version: z.literal(1),
  previousStructure: hash.nullable(),
  structure: z.unknown(),
  action: journalActionSchema,
});
type Action = z.output<typeof journalActionSchema>;

function fingerprint(raw: string | null): string | null {
  return raw === null ? null : createHash("sha256").update(raw).digest("hex");
}

function isDirectory(directory: string): boolean {
  const stat = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!stat) return false;
  if (!stat.isDirectory())
    throw new ConflictError("Subject storage paths must be regular directories");
  return true;
}

export function readSubjectFile(file: string): SubjectMetadata | null {
  const raw = readManagedFile(file);
  return raw === null ? null : parseOrThrow(SubjectMetadataSchema, JSON.parse(raw));
}

interface SubjectOptions {
  groupId?: string;
  icon?: string;
}

/** The ordered group tree lives in structure.json. All changes also touching a subject file
 * can be replayed before opening the file index, so group membership and metadata stay aligned. */
export class SubjectRegistry {
  readonly directory: string;
  readonly #file: string;
  readonly #journal: string;
  readonly #trash: string;
  readonly #now: () => Date;

  constructor(dataRoot: string, now: () => Date) {
    this.directory = path.join(dataRoot, SUBJECTS_DIR);
    this.#file = path.join(dataRoot, SUBJECT_STRUCTURE_FILE);
    this.#journal = path.join(dataRoot, OPERATION_FILE);
    this.#trash = path.join(dataRoot, TRASH);
    this.#now = now;
    this.#recover();
  }

  #read(): { raw: string | null; structure: SubjectStructure } {
    const raw = readManagedFile(this.#file);
    return {
      raw,
      structure: raw === null ? emptySubjectStructure() : parseSubjectStructure(JSON.parse(raw)),
    };
  }

  structure(): SubjectStructure {
    return this.#read().structure;
  }

  #subjectDirectory(slug: string): string {
    isDirectory(this.directory);
    const validated = parseOrThrow(subjectSlug, slug);
    return safeJoin(this.directory, validated);
  }

  #metadata(slug: string): { raw: string; data: SubjectMetadata } {
    const directory = this.#subjectDirectory(slug);
    if (!isDirectory(directory)) throw new NotFoundError("Subject folder is missing");
    const raw = readManagedFile(path.join(directory, SUBJECT_FILE));
    if (raw === null) throw new NotFoundError("Subject metadata is missing");
    return { raw, data: parseOrThrow(SubjectMetadataSchema, JSON.parse(raw)) };
  }

  subject(slug: string): SubjectDto {
    const { data } = this.#metadata(slug);
    const { id, name, color, createdAt, icon } = data;
    const groupId = subjectParentId(this.structure(), id);
    if (!groupId || groupId !== data.groupId)
      throw new ConflictError("Subject group and metadata disagree. Check the user data files.");
    return { id, slug, name, color, createdAt, icon, groupId };
  }

  #begin(): { raw: string | null; structure: SubjectStructure } {
    if (readManagedFile(this.#journal) !== null)
      throw new ConflictError("Restart Mnemo to finish an interrupted subject operation");
    return this.#read();
  }

  #write(raw: string | null, structure: SubjectStructure, action?: Action): void {
    if (readManagedFile(this.#file) !== raw)
      throw new ConflictError("The subject structure changed on disk. Reload before editing.");
    if (!action) {
      writeFileAtomic(this.#file, toStableJson(structure));
      return;
    }
    writeFileAtomic(
      this.#journal,
      toStableJson({
        version: 1,
        previousStructure: fingerprint(raw),
        structure,
        action,
      }),
    );
    this.#recover();
  }

  #recover(): void {
    const raw = readManagedFile(this.#journal);
    if (raw === null) return;
    const journal = parseOrThrow(journalSchema, JSON.parse(raw));
    const structure = parseSubjectStructure(journal.structure);
    const action = journal.action;
    const validMembership =
      action.kind === "write-subject"
        ? subjectParentId(structure, action.metadata.id) === action.metadata.groupId
        : subjectParentId(structure, action.id) === undefined;
    if (!validMembership)
      throw new ConflictError("Subject operation does not match the planned group membership");
    const next = toStableJson(structure);
    const current = readManagedFile(this.#file);
    if (current !== next && fingerprint(current) !== journal.previousStructure)
      throw new ConflictError("The subject structure changed during an interrupted operation");
    this.#apply(action);
    if (current !== next) writeFileAtomic(this.#file, next);
    fs.unlinkSync(this.#journal);
  }

  #apply(action: Action): void {
    const directory = this.#subjectDirectory(action.slug);
    const file = path.join(directory, SUBJECT_FILE);
    if (action.kind === "write-subject") {
      isDirectory(directory);
      const current = readManagedFile(file);
      const next = toStableJson(action.metadata);
      if (current === next) return;
      if (fingerprint(current) !== action.previous)
        throw new ConflictError("Subject metadata changed during an interrupted operation");
      writeFileAtomic(file, next);
      return;
    }
    const destination = safeJoin(this.#trash, action.trashName);
    if (!isDirectory(this.#trash)) fs.mkdirSync(this.#trash, { recursive: true });
    const active = isDirectory(directory);
    const trashed = isDirectory(destination);
    if (active === trashed)
      throw new ConflictError("The subject folder is missing or already exists in trash");
    const metadata = active ? file : path.join(destination, SUBJECT_FILE);
    if (fingerprint(readManagedFile(metadata)) !== action.metadata)
      throw new ConflictError("Subject metadata changed before deletion");
    if (active) fs.renameSync(directory, destination);
  }

  create(slug: string, workspace: Workspace, options: SubjectOptions): SubjectDto {
    const { raw, structure } = this.#begin();
    const directory = this.#subjectDirectory(slug);
    if (isDirectory(directory)) throw new ConflictError("Subject folder already exists");
    const fallback = structure.groups[0]?.id;
    const groupId = options.groupId ?? fallback ?? newId();
    const withGroup =
      options.groupId || fallback
        ? structure
        : appendSubjectGroup(structure, { id: groupId, name: workspace.name });
    const next = appendSubject(withGroup, workspace.id, groupId);
    const metadata = parseOrThrow(SubjectMetadataSchema, {
      ...workspace,
      groupId,
      icon: options.icon ?? DEFAULT_ICON,
      schemaVersion: 2,
    });
    this.#write(raw, next, { kind: "write-subject", slug, previous: null, metadata });
    return this.subject(slug);
  }

  update(slug: string, workspace: Workspace, expected: Workspace, icon?: string): SubjectDto {
    const { structure } = this.#begin();
    const { data, raw } = this.#metadata(slug);
    const { id, name, color, createdAt } = data;
    if (toStableJson({ id, name, color, createdAt }) !== toStableJson(expected))
      throw new ConflictError("Subject metadata changed on disk. Reload before editing.");
    if (subjectParentId(structure, id) !== data.groupId)
      throw new ConflictError("Subject group and metadata disagree. Check the user data files.");
    const metadata = parseOrThrow(SubjectMetadataSchema, {
      ...data,
      ...workspace,
      ...(icon ? { icon } : {}),
    });
    const file = path.join(this.#subjectDirectory(slug), SUBJECT_FILE);
    if (readManagedFile(file) !== raw)
      throw new ConflictError("Subject metadata changed on disk. Reload before editing.");
    writeFileAtomic(file, toStableJson(metadata));
    return this.subject(slug);
  }

  remove(slug: string, id: string): void {
    const { raw, structure } = this.#begin();
    const metadata = this.#metadata(slug);
    if (metadata.data.id !== id)
      throw new ConflictError("Subject metadata changed before deletion");
    const next = removeStructureEntry(structure, id, "subject");
    const stamp = this.#now().toISOString().replace(/[:.]/g, "-");
    this.#write(raw, next, {
      kind: "trash-subject",
      slug,
      id,
      metadata: createHash("sha256").update(metadata.raw).digest("hex"),
      trashName: `${slug}-${stamp}-${newId()}`,
    });
  }

  createGroup(name: string, parentId?: string): SubjectStructure {
    const { raw, structure } = this.#begin();
    const next = appendSubjectGroup(structure, { name, id: newId() }, parentId);
    this.#write(raw, next);
    return next;
  }

  renameGroup(id: string, name: string): SubjectStructure {
    const { raw, structure } = this.#begin();
    const next = renameSubjectGroup(structure, id, name);
    this.#write(raw, next);
    return next;
  }

  deleteGroup(id: string): SubjectStructure {
    const { raw, structure } = this.#begin();
    const next = removeStructureEntry(structure, id, "group");
    this.#write(raw, next);
    return next;
  }

  move(id: string, parentId: string | null, index: number, slug?: string): SubjectStructure {
    const { raw, structure } = this.#begin();
    const next = moveStructureEntry(structure, id, parentId, index);
    const groupId = subjectParentId(next, id);
    if (groupId && !slug) throw new NotFoundError("Subject folder is missing");
    if (slug && groupId) {
      const { data, raw: current } = this.#metadata(slug);
      if (data.id !== id || !findSubjectGroup(next, groupId))
        throw new ConflictError("Subject membership changed on disk");
      this.#write(
        raw,
        next,
        data.groupId === groupId
          ? undefined
          : {
              kind: "write-subject",
              slug,
              previous: fingerprint(current),
              metadata: { ...data, groupId },
            },
      );
    } else {
      this.#write(raw, next);
    }
    return next;
  }
}
