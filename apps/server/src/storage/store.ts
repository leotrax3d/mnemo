import {
  ConflictError,
  CreateObjectBody,
  LearningObjectSchema,
  OBJECT_FILE_MIGRATIONS,
  NotFoundError,
  PatchObjectBody,
  ReplaceObjectBody,
  SUBJECT_FILE_MIGRATIONS,
  ValidationError,
  WorkspaceSchema,
  addItems,
  editMindmapNode,
  fillItemIds,
  mindmapParentLabel,
  type MindmapNodeEdit,
  isId,
  itemCount,
  itemsById,
  lintObject,
  newId,
  itemTexts,
  objectText,
  parseObjectFileDocument,
  parseOrThrow,
  parseWorkspaceFileDocument,
  removeItems,
  slugify,
  toStableJson,
  updateItems,
  type ChangeEvent,
  type ItemChangeDiff,
  type ItemOpResult,
  type ItemsResult,
  type LearningObject,
  type ObjectSummary,
  type ObjectType,
  type ItemHit,
  type SearchHit,
  type SubjectDto,
  type SubjectStructure,
  type Workspace,
  type WorkspaceColor,
  type WorkspaceDto,
} from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import type { EventBus } from "../events.js";
import type { Db } from "./db.js";
import { isInside, isTempFile, safeJoin } from "./fs-utils.js";
import {
  OBJECTS_DIR,
  prepareVersionedFile,
  readManagedFile,
  WORKSPACE_FILE,
  writeVersionedFile,
} from "./file-migrations.js";
import {
  applyOperationPatch,
  OperationLog,
  operationRevision,
  type OperationDocument,
  type OperationRecord,
} from "./operation-log.js";
import { SUBJECT_FILE } from "./subject-migration.js";
import { readSubjectFile, type SubjectRegistry } from "./subject-registry.js";

export interface StoreOptions {
  dataRoot: string;
  db: Db;
  bus: EventBus;
  now?: () => Date;
  subjects?: SubjectRegistry;
}

type ObjectChange = "object.created" | "object.updated" | "object.deleted";

/** Field-level diff of the given items: only fields that change, before and after. */
function itemDiff(
  beforeObj: LearningObject,
  afterObj: LearningObject,
  ids: readonly string[],
): ItemChangeDiff[] {
  const before = itemsById(beforeObj);
  const after = itemsById(afterObj);
  const diff: ItemChangeDiff[] = [];
  for (const itemId of new Set(ids)) {
    const old = before.get(itemId) ?? {};
    const next = after.get(itemId) ?? {};
    const change: ItemChangeDiff = { id: itemId, before: {}, after: {} };
    for (const key of new Set([...Object.keys(old), ...Object.keys(next)])) {
      if (toStableJson(old[key]) === toStableJson(next[key])) continue;
      if (old[key] !== undefined) change.before[key] = old[key];
      if (next[key] !== undefined) change.after[key] = next[key];
    }
    if (Object.keys(change.before).length || Object.keys(change.after).length) diff.push(change);
  }
  return diff;
}

/** Items of a journaled document. Unreadable or absent documents have no items. */
function itemsOfDocument(document: OperationDocument): Map<string, Record<string, unknown>> {
  if (document === null) return new Map();
  try {
    return itemsById(parseObjectFileDocument(document).data);
  } catch {
    return new Map();
  }
}

function historyEntry({ id, author, groupId, turnId, replay, ts, patch }: OperationRecord) {
  return {
    id,
    author,
    groupId,
    ...(turnId === undefined ? {} : { turnId }),
    ...(replay === undefined ? {} : { replay }),
    ts,
    beforeRevision: patch.before,
    afterRevision: patch.after,
  };
}

interface WorkspaceEntry {
  ws: Workspace;
  slug: string;
  dir: string;
  objects: Map<string, LearningObject>;
}

export interface LoadReport {
  workspaces: number;
  objects: number;
  invalid: { file: string; error: string }[];
}

/** Every object type keeps its items under a field; the index stores the item count. */
function summarize(obj: LearningObject, hasSources: boolean): ObjectSummary {
  return {
    id: obj.id,
    type: obj.type,
    title: obj.title,
    tags: obj.tags,
    itemCount: itemCount(obj),
    updatedAt: obj.updatedAt,
    quality: lintObject(obj, { expectSourceRefs: hasSources }).score,
  };
}

/** Any `sources/<id>/` folder present. Mirrors SourceStore.has without loading. */
function hasSourceDirs(wsDir: string): boolean {
  try {
    return fs.readdirSync(path.join(wsDir, "sources")).some(isId);
  } catch {
    return false;
  }
}

/** Turns free text into a safe FTS5 prefix query: `"tok1"* "tok2"*` (implicit AND). */
export function toFtsQuery(q: string): string {
  const tokens = q.match(/[\p{L}\p{N}_]+/gu) ?? [];
  return tokens
    .slice(0, 12)
    .map((t) => `"${t}"*`)
    .join(" ");
}

/**
 * Files are the source of truth. The store keeps a parsed copy in memory, mirrors metadata and
 * search text into SQLite, and emits change events for API writes and external edits alike.
 * All file operations are synchronous so writes never interleave.
 */
export class Store {
  readonly dataRoot: string;
  readonly workspacesDir: string;
  readonly metadataFile: string;
  readonly subjects?: SubjectRegistry;
  readonly #db: Db;
  readonly #bus: EventBus;
  readonly #now: () => Date;
  readonly #byId = new Map<string, WorkspaceEntry>();

  constructor(opts: StoreOptions) {
    this.dataRoot = path.resolve(opts.dataRoot);
    this.subjects = opts.subjects;
    this.workspacesDir = opts.subjects?.directory ?? path.join(this.dataRoot, "workspaces");
    this.metadataFile = opts.subjects ? SUBJECT_FILE : WORKSPACE_FILE;
    this.#db = opts.db;
    this.#bus = opts.bus;
    this.#now = opts.now ?? (() => new Date());
  }

  /* -------------------------------------------------------------- load / index */

  /** Replay crash intents before a migration can change the disk revision or load reads it. */
  recoverOperations(): LoadReport["invalid"] {
    if (!fs.existsSync(this.workspacesDir)) return [];
    const conflicts: LoadReport["invalid"] = [];
    for (const entry of fs.readdirSync(this.workspacesDir, { withFileTypes: true })) {
      if (!entry.isDirectory() || entry.name.startsWith(".")) continue;
      const dir = safeJoin(this.workspacesDir, entry.name);
      for (const outcome of this.#operationLog(dir).recover()) {
        if (outcome.status === "conflict") {
          conflicts.push({
            file: safeJoin(dir, OBJECTS_DIR, `${outcome.objectId}.json`),
            error: outcome.error ?? "Operation recovery could not determine the object revision.",
          });
        }
      }
    }
    return conflicts;
  }

  /** Scans the data root and rebuilds the file-derived index. Review history is untouched. */
  load(): LoadReport {
    fs.mkdirSync(this.workspacesDir, { recursive: true });
    this.#byId.clear();
    const report: LoadReport = { workspaces: 0, objects: 0, invalid: [] };
    const tx = this.#db.transaction(() => {
      this.#db.exec(
        "DELETE FROM objects; DELETE FROM objects_fts; DELETE FROM items_fts; DELETE FROM workspaces;",
      );
      for (const dirent of fs.readdirSync(this.workspacesDir, { withFileTypes: true })) {
        if (!dirent.isDirectory() || dirent.name.startsWith(".")) continue;
        const entry = this.#readWorkspaceDir(dirent.name, report);
        if (!entry) continue;
        report.workspaces++;
        report.objects += entry.objects.size;
      }
    });
    tx();
    return report;
  }

  #readWorkspaceDir(slug: string, report?: LoadReport): WorkspaceEntry | null {
    const dir = safeJoin(this.workspacesDir, slug);
    if (!fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()) return null;
    const file = path.join(dir, this.metadataFile);
    const ws = this.#parseWorkspaceFile(file, report);
    if (!ws || this.#byId.has(ws.id)) return null;
    const entry: WorkspaceEntry = { ws, slug, dir, objects: new Map() };
    this.#byId.set(ws.id, entry);
    this.#indexWorkspace(entry);
    const objectsDir = path.join(dir, OBJECTS_DIR);
    if (fs.lstatSync(objectsDir, { throwIfNoEntry: false })?.isDirectory()) {
      for (const name of fs.readdirSync(objectsDir)) {
        if (!name.endsWith(".json") || isTempFile(name)) continue;
        const res = this.#parseObjectFile(path.join(objectsDir, name));
        if (res.ok) {
          entry.objects.set(res.object.id, res.object);
          this.#indexObject(ws.id, res.object);
        } else {
          report?.invalid.push({ file: path.join(objectsDir, name), error: res.error });
        }
      }
    }
    return entry;
  }

  #parseWorkspaceFile(file: string, report?: LoadReport): Workspace | null {
    try {
      if (this.subjects) {
        const subject = readSubjectFile(file);
        if (!subject) return null;
        const { id, name, color, createdAt } = subject;
        return { id, name, color, createdAt };
      }
      const raw = readManagedFile(file);
      return raw === null ? null : parseWorkspaceFileDocument(JSON.parse(raw)).data;
    } catch (err) {
      report?.invalid.push({ file, error: fileError(err) });
    }
    return null;
  }

  #parseObjectFile(
    file: string,
  ): { ok: true; object: LearningObject } | { ok: false; error: string; missing?: true } {
    let object: LearningObject;
    try {
      const raw = readManagedFile(file);
      if (raw === null) return { ok: false, error: "missing", missing: true };
      object = parseObjectFileDocument(JSON.parse(raw)).data;
    } catch (err) {
      return { ok: false, error: fileError(err) };
    }
    const expected = path.basename(file, ".json");
    if (object.id !== expected) {
      return {
        ok: false,
        error: `id "${object.id}" does not match file name "${expected}.json"`,
      };
    }
    return { ok: true, object };
  }

  #indexWorkspace(entry: WorkspaceEntry): void {
    this.#db
      .prepare(
        `INSERT INTO workspaces (id, slug, name, color, created_at) VALUES (?, ?, ?, ?, ?)
         ON CONFLICT(id) DO UPDATE SET slug = excluded.slug, name = excluded.name, color = excluded.color`,
      )
      .run(entry.ws.id, entry.slug, entry.ws.name, entry.ws.color, entry.ws.createdAt);
  }

  #unindexWorkspace(id: string): void {
    this.#db.transaction(() => {
      this.#db.prepare("DELETE FROM workspaces WHERE id = ?").run(id);
      this.#db.prepare("DELETE FROM objects WHERE workspace_id = ?").run(id);
      this.#db.prepare("DELETE FROM objects_fts WHERE workspace_id = ?").run(id);
      this.#db.prepare("DELETE FROM items_fts WHERE workspace_id = ?").run(id);
    })();
  }

  #indexObject(wsId: string, obj: LearningObject): void {
    this.#db.transaction(() => {
      this.#db
        .prepare(
          `INSERT INTO objects (workspace_id, id, type, title, tags, item_count, created_at, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, id) DO UPDATE SET type = excluded.type, title = excluded.title,
             tags = excluded.tags, item_count = excluded.item_count, updated_at = excluded.updated_at`,
        )
        .run(
          wsId,
          obj.id,
          obj.type,
          obj.title,
          JSON.stringify(obj.tags),
          itemCount(obj),
          obj.createdAt,
          obj.updatedAt,
        );
      this.#db
        .prepare("DELETE FROM objects_fts WHERE workspace_id = ? AND object_id = ?")
        .run(wsId, obj.id);
      this.#db
        .prepare(
          "INSERT INTO objects_fts (title, body, workspace_id, object_id) VALUES (?, ?, ?, ?)",
        )
        .run(obj.title, objectText(obj), wsId, obj.id);
      this.#db
        .prepare("DELETE FROM items_fts WHERE workspace_id = ? AND object_id = ?")
        .run(wsId, obj.id);
      const insert = this.#db.prepare(
        "INSERT INTO items_fts (text, workspace_id, object_id, item_id) VALUES (?, ?, ?, ?)",
      );
      for (const item of itemTexts(obj)) insert.run(item.text, wsId, obj.id, item.id);
    })();
  }

  #unindexObject(wsId: string, id: string): void {
    this.#db.transaction(() => {
      this.#db.prepare("DELETE FROM objects WHERE workspace_id = ? AND id = ?").run(wsId, id);
      this.#db
        .prepare("DELETE FROM objects_fts WHERE workspace_id = ? AND object_id = ?")
        .run(wsId, id);
      this.#db
        .prepare("DELETE FROM items_fts WHERE workspace_id = ? AND object_id = ?")
        .run(wsId, id);
    })();
  }

  #emit(event: ChangeEvent): void {
    this.#bus.emit(event);
  }

  /* -------------------------------------------------------------- workspaces */

  #entry(wsId: string): WorkspaceEntry {
    const entry = isId(wsId) ? this.#byId.get(wsId) : undefined;
    if (!entry) throw new NotFoundError(`workspace "${wsId}" not found`);
    return entry;
  }

  #dto(entry: WorkspaceEntry): WorkspaceDto {
    return { ...entry.ws, slug: entry.slug };
  }

  listWorkspaces(): WorkspaceDto[] {
    return [...this.#byId.values()]
      .map((e) => this.#dto(e))
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt) || a.name.localeCompare(b.name));
  }

  getWorkspace(wsId: string): WorkspaceDto {
    return this.#dto(this.#entry(wsId));
  }

  #subjectRegistry(): SubjectRegistry {
    if (!this.subjects) throw new NotFoundError("Subject layout is unavailable");
    return this.subjects;
  }

  getSubject(id: string): SubjectDto {
    return this.#subjectRegistry().subject(this.#entry(id).slug);
  }

  listSubjects(): SubjectDto[] {
    return this.listWorkspaces().map(({ id }) => this.getSubject(id));
  }

  moveSubjectEntry(id: string, parentId: string | null, index: number): SubjectStructure {
    const slug = this.#byId.get(id)?.slug;
    const structure = this.#subjectRegistry().move(id, parentId, index, slug);
    if (slug) this.#emit({ kind: "workspace.updated", workspaceId: id, origin: "api" });
    return structure;
  }

  /** Absolute workspace folder, e.g. for agent cwd. */
  workspaceDir(wsId: string): string {
    return this.#entry(wsId).dir;
  }

  #uniqueSlug(name: string): string {
    const base = slugify(name);
    for (let i = 1; ; i++) {
      const slug = i === 1 ? base : `${base}-${i}`;
      if (!fs.existsSync(safeJoin(this.workspacesDir, slug))) return slug;
    }
  }

  createWorkspace(input: {
    name: string;
    color?: WorkspaceColor | undefined;
    groupId?: string;
    icon?: string;
  }): WorkspaceDto {
    const ws = parseOrThrow(WorkspaceSchema, {
      id: newId(),
      name: input.name,
      color: input.color,
      createdAt: this.#now().toISOString(),
    });
    const slug = this.#uniqueSlug(ws.name);
    const dir = safeJoin(this.workspacesDir, slug);
    const entry: WorkspaceEntry = { ws, slug, dir, objects: new Map() };
    if (this.subjects) this.subjects.create(slug, ws, input);
    else {
      fs.mkdirSync(path.join(dir, OBJECTS_DIR), { recursive: true });
      writeVersionedFile(
        path.join(dir, this.metadataFile),
        ws,
        SUBJECT_FILE_MIGRATIONS,
        parseWorkspaceFileDocument,
      );
    }
    this.#byId.set(ws.id, entry);
    this.#indexWorkspace(entry);
    this.#emit({ kind: "workspace.created", workspaceId: ws.id, origin: "api" });
    return this.#dto(entry);
  }

  updateWorkspace(
    wsId: string,
    patch: { name?: string | undefined; color?: WorkspaceColor | undefined; icon?: string },
  ): WorkspaceDto {
    const entry = this.#entry(wsId);
    const ws = parseOrThrow(WorkspaceSchema, {
      ...entry.ws,
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.color !== undefined ? { color: patch.color } : {}),
    });
    this.#guardDirectory(entry.dir);
    if (this.subjects) this.subjects.update(entry.slug, ws, entry.ws, patch.icon);
    else {
      writeVersionedFile(
        path.join(entry.dir, this.metadataFile),
        ws,
        SUBJECT_FILE_MIGRATIONS,
        parseWorkspaceFileDocument,
        entry.ws,
      );
    }
    entry.ws = ws;
    this.#indexWorkspace(entry);
    this.#emit({ kind: "workspace.updated", workspaceId: ws.id, origin: "api" });
    return this.#dto(entry);
  }

  /** Moves the folder to `<dataRoot>/.trash/` instead of deleting it. Review history stays. */
  deleteWorkspace(wsId: string): void {
    const entry = this.#entry(wsId);
    if (this.subjects) this.subjects.remove(entry.slug, wsId);
    else {
      const trash = safeJoin(this.dataRoot, ".trash");
      fs.mkdirSync(trash, { recursive: true });
      const stamp = this.#now().toISOString().replace(/[:.]/g, "-");
      fs.renameSync(entry.dir, path.join(trash, `${entry.slug}-${stamp}`));
    }
    this.#byId.delete(wsId);
    this.#unindexWorkspace(wsId);
    this.#emit({ kind: "workspace.deleted", workspaceId: wsId, origin: "api" });
  }

  /* -------------------------------------------------------------- objects */

  #objectFile(entry: WorkspaceEntry, id: string): string {
    if (!isId(id)) throw new ValidationError(`id: invalid object id "${id}"`);
    this.#guardDirectory(entry.dir);
    this.#guardDirectory(path.join(entry.dir, OBJECTS_DIR), true);
    return safeJoin(entry.dir, OBJECTS_DIR, `${id}.json`);
  }

  #guardDirectory(dir: string, allowMissing = false): void {
    const stat = fs.lstatSync(dir, { throwIfNoEntry: false });
    if (!stat?.isDirectory() && (stat || !allowMissing))
      throw new ConflictError("The learning data folder changed on disk. Reload before editing.");
  }

  #get(entry: WorkspaceEntry, id: string): LearningObject {
    const obj = isId(id) ? entry.objects.get(id) : undefined;
    if (!obj) throw new NotFoundError(`object "${id}" not found`);
    return obj;
  }

  #operationLog(subjectDir: string): OperationLog {
    return new OperationLog(subjectDir, this.#db, { now: this.#now });
  }

  #commitObject(
    entry: WorkspaceEntry,
    id: string,
    next: LearningObject | null,
    expected?: LearningObject,
    turnId?: string,
  ) {
    const document = prepareVersionedFile(
      this.#objectFile(entry, id),
      next,
      OBJECT_FILE_MIGRATIONS,
      parseObjectFileDocument,
      expected,
    );
    return this.#operationLog(entry.dir).commit({
      objectId: id,
      ...(turnId === undefined ? { author: "user" } : { author: "agent", turnId }),
      before: document.before as OperationDocument,
      after: document.after as OperationDocument,
    });
  }

  #persist(
    entry: WorkspaceEntry,
    obj: LearningObject,
    kind: "object.created" | "object.updated",
    turnId?: string,
  ): void {
    const expected = kind === "object.updated" ? this.#get(entry, obj.id) : undefined;
    if (!this.#commitObject(entry, obj.id, obj, expected, turnId)) return;
    this.#publishObject(entry, obj.id, obj, kind);
  }

  #publishObject(
    entry: WorkspaceEntry,
    id: string,
    object: LearningObject | null,
    kind: ObjectChange,
  ): void {
    if (object) {
      this.#indexObject(entry.ws.id, object);
      entry.objects.set(id, object);
    } else {
      this.#unindexObject(entry.ws.id, id);
      entry.objects.delete(id);
    }
    this.#emit({ kind, workspaceId: entry.ws.id, objectId: id, origin: "api" });
  }

  #readRevision(entry: WorkspaceEntry, id: string): OperationDocument {
    const raw = readManagedFile(this.#objectFile(entry, id));
    if (raw === null) return null;
    try {
      const parsed = parseObjectFileDocument(JSON.parse(raw));
      if (parsed.data.id === id && parsed.fromVersion === parsed.schemaVersion)
        return parsed.document as OperationDocument;
    } catch (error) {
      if (!(error instanceof SyntaxError) && !(error instanceof ValidationError)) throw error;
    }
    throw new ConflictError(
      "The object's current file is invalid. Check it before restoring history.",
    );
  }

  objectHistory(wsId: string, id: string) {
    const entry = this.#entry(wsId);
    const document = this.#readRevision(entry, id);
    const history = this.#operationLog(entry.dir).history(id);
    if (document === null && !history.length) throw new NotFoundError(`object "${id}" not found`);
    return {
      revision: operationRevision(document),
      exists: document !== null,
      operations: history.reverse().map(historyEntry),
    };
  }

  replayObjectOperation(
    wsId: string,
    id: string,
    operationId: string,
    expectedRevision: string,
    direction: "forward" | "backward",
  ) {
    const entry = this.#entry(wsId);
    const current = this.#readRevision(entry, id);
    if (operationRevision(current) !== expectedRevision)
      throw new ConflictError("The object revision changed. Reload its history before retrying.");
    const log = this.#operationLog(entry.dir);
    const operation = log.history(id).find((candidate) => candidate.id === operationId);
    if (!operation) throw new NotFoundError("Object operation is no longer available.");
    const after = applyOperationPatch(current, operation.patch, direction);
    const restored = after === null ? null : parseObjectFileDocument(after);
    if (restored && (restored.fromVersion !== restored.schemaVersion || restored.data.id !== id))
      throw new ConflictError("The historical revision cannot be restored by this schema version.");

    const replay = log.commit({
      objectId: id,
      author: "user",
      before: current,
      after,
      replay: { operationId, action: direction === "backward" ? "undo" : "redo" },
    });
    if (!replay) throw new ConflictError("This operation made no change.");
    const event =
      restored === null ? "object.deleted" : current === null ? "object.created" : "object.updated";
    this.#publishObject(entry, id, restored?.data ?? null, event);
    return { operationId: replay.id, revision: replay.patch.after, exists: restored !== null };
  }

  listObjects(wsId: string, type?: ObjectType): ObjectSummary[] {
    const entry = this.#entry(wsId);
    const hasSources = hasSourceDirs(entry.dir);
    return [...entry.objects.values()]
      .filter((o) => !type || o.type === type)
      .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || (a.id < b.id ? -1 : 1))
      .map((o) => summarize(o, hasSources));
  }

  /** All objects of a workspace, oldest first. */
  objects(wsId: string): LearningObject[] {
    return [...this.#entry(wsId).objects.values()].sort(
      (a, b) => a.createdAt.localeCompare(b.createdAt) || (a.id < b.id ? -1 : 1),
    );
  }

  getObject(wsId: string, id: string): LearningObject {
    return this.#get(this.#entry(wsId), id);
  }

  /** Optional `id` is honoured if free (imports); item IDs are generated when missing. */
  createObject(wsId: string, raw: unknown, turnId?: string): LearningObject {
    const entry = this.#entry(wsId);
    const body = parseOrThrow(CreateObjectBody, raw);
    const id = body.id === undefined ? newId() : body.id;
    if (!isId(id)) throw new ValidationError(`id: invalid object id`);
    if (entry.objects.has(id)) throw new ConflictError(`id: object "${id}" already exists`);
    const now = this.#now().toISOString();
    const obj = parseOrThrow(LearningObjectSchema, {
      ...fillItemIds(body.type, body),
      id,
      createdAt: now,
      updatedAt: now,
    });
    this.#persist(entry, obj, "object.created", turnId);
    return obj;
  }

  /** Full replacement. Keeps id and createdAt; type can't change. */
  replaceObject(wsId: string, id: string, raw: unknown, turnId?: string): LearningObject {
    const entry = this.#entry(wsId);
    const existing = this.#get(entry, id);
    const body = parseOrThrow(ReplaceObjectBody, raw);
    if (body.type !== existing.type) {
      throw new ValidationError(`type: can't change ${existing.type} to ${body.type}`);
    }
    const obj = parseOrThrow(LearningObjectSchema, {
      ...fillItemIds(body.type, body),
      id,
      createdAt: existing.createdAt,
      updatedAt: this.#now().toISOString(),
    });
    this.#persist(entry, obj, "object.updated", turnId);
    return obj;
  }

  patchObject(wsId: string, id: string, raw: unknown, turnId?: string): LearningObject {
    const entry = this.#entry(wsId);
    const existing = this.#get(entry, id);
    const patch = parseOrThrow(PatchObjectBody, raw);
    const obj = parseOrThrow(LearningObjectSchema, {
      ...existing,
      ...patch,
      updatedAt: this.#now().toISOString(),
    });
    this.#persist(entry, obj, "object.updated", turnId);
    return obj;
  }

  deleteObject(wsId: string, id: string, turnId?: string): void {
    const entry = this.#entry(wsId);
    this.#commitObject(entry, id, null, this.#get(entry, id), turnId);
    this.#publishObject(entry, id, null, "object.deleted");
  }

  #itemOp(
    wsId: string,
    id: string,
    op: (obj: LearningObject, now: Date) => ItemOpResult,
    turnId?: string,
  ): ItemsResult {
    const entry = this.#entry(wsId);
    const { object, ids } = op(this.#get(entry, id), this.#now());
    this.#persist(entry, object, "object.updated", turnId);
    return { ok: true, id, count: itemCount(object), ids };
  }

  addItems(
    wsId: string,
    id: string,
    items: readonly unknown[],
    position?: number,
    turnId?: string,
  ): ItemsResult {
    return this.#itemOp(wsId, id, (obj, now) => addItems(obj, items, now, position), turnId);
  }

  updateItems(wsId: string, id: string, patches: readonly unknown[], turnId?: string): ItemsResult {
    return this.#itemOp(wsId, id, (obj, now) => updateItems(obj, patches, now), turnId);
  }

  removeItems(wsId: string, id: string, ids: readonly string[], turnId?: string): ItemsResult {
    return this.#itemOp(wsId, id, (obj, now) => removeItems(obj, ids, now), turnId);
  }

  editMindmapNode(wsId: string, id: string, edit: MindmapNodeEdit, turnId?: string): ItemsResult {
    return this.#itemOp(wsId, id, (obj, now) => editMindmapNode(obj, edit, now), turnId);
  }

  /** Validates a change against the current file without writing it. */
  previewChange(wsId: string, id: string, op: (obj: LearningObject, now: Date) => ItemOpResult) {
    const entry = this.#entry(wsId);
    const document = this.#readRevision(entry, id);
    if (document === null) throw new NotFoundError(`object "${id}" not found`);
    const { data } = parseObjectFileDocument(document);
    const { object, ids } = op(data, this.#now());
    return { baseRevision: operationRevision(document), before: data, after: object, ids };
  }

  /** Review diff for a node rename/move, with the old and new parent labels. */
  previewMindmapNodeEdit(wsId: string, id: string, edit: MindmapNodeEdit) {
    const preview = this.previewChange(wsId, id, (obj, now) => editMindmapNode(obj, edit, now));
    const diff = itemDiff(preview.before, preview.after, [edit.nodeId]);
    const oldParent = mindmapParentLabel(preview.before, edit.nodeId);
    const newParent = mindmapParentLabel(preview.after, edit.nodeId);
    const change = diff[0] ?? { id: edit.nodeId, before: {}, after: {} };
    if (oldParent !== newParent) {
      if (oldParent !== undefined) change.before.parent = oldParent;
      if (newParent !== undefined) change.after.parent = newParent;
    }
    const changed = Object.keys(change.before).length + Object.keys(change.after).length > 0;
    return {
      baseRevision: preview.baseRevision,
      itemCount: changed ? 1 : 0,
      diff: changed ? [change] : [],
      touchesUserAuthoredContent: this.userAuthoredItemIds(wsId, id).has(edit.nodeId),
    };
  }

  /** Review preview for added items: the new items as "after" entries. */
  previewItemAddition(wsId: string, id: string, items: readonly unknown[], position?: number) {
    const preview = this.previewChange(wsId, id, (obj, now) => addItems(obj, items, now, position));
    const after = itemsById(preview.after);
    return {
      baseRevision: preview.baseRevision,
      itemCount: preview.ids.length,
      diff: preview.ids.map((itemId) => ({
        id: itemId,
        before: {},
        after: after.get(itemId) ?? {},
      })),
      /**
       * List additions keep their previewed ids, so accepting stores exactly what was reviewed
       * and single items can be picked. Mind-map additions carry subtrees and stay as sent.
       */
      items:
        preview.after.type === "mindmap"
          ? [...items]
          : preview.ids.map((itemId) => after.get(itemId)),
    };
  }

  previewItemRemoval(wsId: string, id: string, ids: readonly string[]) {
    const entry = this.#entry(wsId);
    const document = this.#readRevision(entry, id);
    if (document === null) throw new NotFoundError(`object "${id}" not found`);
    const { data } = parseObjectFileDocument(document);
    const { object } = removeItems(data, ids, this.#now());
    return {
      baseRevision: operationRevision(document),
      itemCount: itemCount(data) - itemCount(object),
    };
  }

  hasAcceptedItemRemoval(wsId: string, id: string, operationId: string): boolean {
    return this.#operationLog(this.#entry(wsId).dir).hasCommittedOperation(id, operationId);
  }

  /**
   * Ids of items whose most recent retained change was made by the user. Walks the journal
   * backwards from the current file. Older history beyond retention counts as unknown.
   */
  userAuthoredItemIds(wsId: string, id: string): Set<string> {
    const entry = this.#entry(wsId);
    let document = this.#readRevision(entry, id);
    const decided = new Set<string>();
    const user = new Set<string>();
    if (document === null) return user;
    const records = this.#operationLog(entry.dir).history(id);
    for (let i = records.length - 1; i >= 0; i--) {
      const record = records[i];
      if (!record) break;
      let previous: OperationDocument;
      try {
        previous = applyOperationPatch(document, record.patch, "backward");
      } catch {
        break;
      }
      const after = itemsOfDocument(document);
      const before = itemsOfDocument(previous);
      for (const itemId of new Set([...after.keys(), ...before.keys()])) {
        if (decided.has(itemId)) continue;
        if (toStableJson(after.get(itemId)) === toStableJson(before.get(itemId))) continue;
        decided.add(itemId);
        if (record.author === "user") user.add(itemId);
      }
      document = previous;
    }
    return user;
  }

  /** Validates an agent update without writing it and returns a field-level diff for review. */
  previewItemUpdate(wsId: string, id: string, patches: readonly unknown[]) {
    const entry = this.#entry(wsId);
    const document = this.#readRevision(entry, id);
    if (document === null) throw new NotFoundError(`object "${id}" not found`);
    const { data } = parseObjectFileDocument(document);
    const { object, ids } = updateItems(data, patches, this.#now());
    const diff = itemDiff(data, object, ids);
    const userAuthored = this.userAuthoredItemIds(wsId, id);
    return {
      baseRevision: operationRevision(document),
      itemCount: diff.length,
      diff,
      touchesUserAuthoredContent: diff.some(({ id }) => userAuthored.has(id)),
    };
  }

  /** Applies the exact reviewed removal via the same journal, index and events as direct edits. */
  acceptItemRemoval(
    wsId: string,
    id: string,
    ids: readonly string[],
    expectedRevision: string,
    turnId: string,
    operationId: string,
  ): void {
    this.acceptReviewedChange(wsId, id, expectedRevision, turnId, operationId, (data, now) =>
      removeItems(data, ids, now),
    );
  }

  /** Applies the exact reviewed patches. The revision check makes stale reviews fail. */
  acceptItemUpdate(
    wsId: string,
    id: string,
    patches: readonly unknown[],
    expectedRevision: string,
    turnId: string,
    operationId: string,
  ): void {
    this.acceptReviewedChange(wsId, id, expectedRevision, turnId, operationId, (data, now) =>
      updateItems(data, patches, now),
    );
  }

  acceptReviewedChange(
    wsId: string,
    id: string,
    expectedRevision: string,
    turnId: string,
    operationId: string,
    op: (obj: LearningObject, now: Date) => ItemOpResult,
  ): void {
    const entry = this.#entry(wsId);
    const before = this.#readRevision(entry, id);
    if (before === null || operationRevision(before) !== expectedRevision)
      throw new ConflictError("The object revision changed. Request a new proposal.");
    const { data } = parseObjectFileDocument(before);
    const { object } = op(data, this.#now());
    const document = prepareVersionedFile(
      this.#objectFile(entry, id),
      object,
      OBJECT_FILE_MIGRATIONS,
      parseObjectFileDocument,
      data,
    );
    const operation = this.#operationLog(entry.dir).commit({
      objectId: id,
      author: "agent",
      turnId,
      operationId,
      before,
      after: document.after as OperationDocument,
    });
    if (!operation) throw new ConflictError("The proposal made no change.");
    this.#publishObject(entry, id, object, "object.updated");
  }

  /* -------------------------------------------------------------- search */

  search(q: string, opts: { workspaceId?: string; limit?: number } = {}): SearchHit[] {
    const match = toFtsQuery(q);
    if (!match) return [];
    if (opts.workspaceId) this.#entry(opts.workspaceId);
    const rows = this.#db
      .prepare(
        `SELECT workspace_id AS workspaceId, object_id AS objectId, title,
                snippet(objects_fts, -1, '**', '**', '…', 12) AS snippet
         FROM objects_fts
         WHERE objects_fts MATCH ? ${opts.workspaceId ? "AND workspace_id = ?" : ""}
         ORDER BY bm25(objects_fts, 5.0, 1.0)
         LIMIT ?`,
      )
      .all(...[match, ...(opts.workspaceId ? [opts.workspaceId] : []), opts.limit ?? 20]) as Omit<
      SearchHit,
      "type"
    >[];
    return rows.flatMap((row) => {
      const obj = this.#byId.get(row.workspaceId)?.objects.get(row.objectId);
      return obj ? [{ ...row, type: obj.type }] : [];
    });
  }

  /** Items (cards, entries, nodes…) matching `q`, best first. */
  searchItems(q: string, opts: { workspaceId?: string; limit?: number } = {}): ItemHit[] {
    const match = toFtsQuery(q);
    if (!match) return [];
    if (opts.workspaceId) this.#entry(opts.workspaceId);
    const rows = this.#db
      .prepare(
        `SELECT workspace_id AS workspaceId, object_id AS objectId, item_id AS itemId,
                snippet(items_fts, 0, '**', '**', '…', 10) AS snippet
         FROM items_fts
         WHERE items_fts MATCH ? ${opts.workspaceId ? "AND workspace_id = ?" : ""}
         ORDER BY bm25(items_fts)
         LIMIT ?`,
      )
      .all(...[match, ...(opts.workspaceId ? [opts.workspaceId] : []), opts.limit ?? 20]) as {
      workspaceId: string;
      objectId: string;
      itemId: string;
      snippet: string;
    }[];
    return rows.flatMap((row) => {
      const obj = this.#byId.get(row.workspaceId)?.objects.get(row.objectId);
      return obj ? [{ ...row, type: obj.type, objectTitle: obj.title }] : [];
    });
  }

  /* -------------------------------------------------------------- external edits */

  /**
   * Reconciles one changed path under `workspaces/` with memory + index and emits events.
   * Our own writes produce identical content and are ignored.
   */
  reconcilePath(absPath: string): void {
    if (!isInside(this.workspacesDir, absPath) || isTempFile(absPath)) return;
    const parts = path.relative(this.workspacesDir, absPath).split(path.sep).filter(Boolean);
    const [slug, second, third] = parts;
    if (!slug || slug.startsWith(".")) return;
    if (parts.length === 1 || (parts.length === 2 && second === this.metadataFile)) {
      this.#reconcileWorkspace(slug);
    } else if (parts.length === 2 && second === OBJECTS_DIR) {
      this.#reconcileObjectsDir(slug);
    } else if (parts.length === 3 && second === OBJECTS_DIR && third?.endsWith(".json")) {
      this.#reconcileObject(slug, path.basename(third, ".json"));
    }
  }

  #entryBySlug(slug: string): WorkspaceEntry | undefined {
    for (const entry of this.#byId.values()) if (entry.slug === slug) return entry;
    return undefined;
  }

  #reconcileWorkspace(slug: string): void {
    let dir: string;
    try {
      dir = safeJoin(this.workspacesDir, slug);
    } catch {
      return;
    }
    const known = this.#entryBySlug(slug);
    const ws = fs.lstatSync(dir, { throwIfNoEntry: false })?.isDirectory()
      ? this.#parseWorkspaceFile(path.join(dir, this.metadataFile))
      : null;
    if (!ws) {
      if (known && !fs.existsSync(path.join(dir, this.metadataFile))) {
        this.#byId.delete(known.ws.id);
        this.#unindexWorkspace(known.ws.id);
        this.#emit({ kind: "workspace.deleted", workspaceId: known.ws.id, origin: "external" });
      }
      return;
    }
    if (!known) {
      if (this.#byId.has(ws.id)) return;
      const entry = this.#readWorkspaceDir(slug);
      if (entry)
        this.#emit({ kind: "workspace.created", workspaceId: entry.ws.id, origin: "external" });
      return;
    }
    if (known.ws.id !== ws.id) return;
    if (toStableJson(known.ws) === toStableJson(ws)) return;
    known.ws = ws;
    this.#indexWorkspace(known);
    this.#emit({ kind: "workspace.updated", workspaceId: ws.id, origin: "external" });
  }

  /** Directory-level event (e.g. the objects folder vanished): reconcile every known object. */
  #reconcileObjectsDir(slug: string): void {
    const entry = this.#entryBySlug(slug);
    if (!entry) return;
    for (const id of [...entry.objects.keys()]) this.#reconcileObject(slug, id);
  }

  #reconcileObject(slug: string, id: string): void {
    const entry = this.#entryBySlug(slug);
    if (!entry || !isId(id)) return;
    const wsId = entry.ws.id;
    const objectsDir = path.join(entry.dir, OBJECTS_DIR);
    const stat = fs.lstatSync(objectsDir, { throwIfNoEntry: false });
    if (stat && !stat.isDirectory()) return;
    const res = this.#parseObjectFile(safeJoin(objectsDir, `${id}.json`));
    const known = entry.objects.get(id);
    if (!res.ok) {
      if (res.missing) {
        if (!known) return;
        entry.objects.delete(id);
        this.#unindexObject(wsId, id);
        this.#emit({ kind: "object.deleted", workspaceId: wsId, objectId: id, origin: "external" });
      } else {
        this.#emit({
          kind: "object.invalid",
          workspaceId: wsId,
          objectId: id,
          error: res.error,
          origin: "external",
        });
      }
      return;
    }
    if (known && toStableJson(known) === toStableJson(res.object)) return;
    entry.objects.set(id, res.object);
    this.#indexObject(wsId, res.object);
    this.#emit({
      kind: known ? "object.updated" : "object.created",
      workspaceId: wsId,
      objectId: id,
      origin: "external",
    });
  }
}

function fileError(error: unknown): string {
  return error instanceof SyntaxError ? `invalid JSON: ${error.message}` : (error as Error).message;
}
