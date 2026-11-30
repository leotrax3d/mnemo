import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import { ConflictError, IdSchema, isId, toStableJson, ValidationError } from "@mnemo/core";
import { z } from "zod";
import type { Db } from "./db.js";
import { readManagedFile } from "./file-migrations.js";
import { safeJoin, writeFileAtomic } from "./fs-utils.js";

const DAY_MS = 86_400_000;
const DEFAULT_RETENTION = { maxEntries: 500, maxAgeMs: 30 * DAY_MS };
const REVISION = z.string().regex(/^[0-9a-f]{64}$/);
const STEP = z.union([z.string(), z.number().int().nonnegative()]);
const JSON_VALUE = z.json();
type JsonValue = z.output<typeof JSON_VALUE>;
type JsonObject = { [key: string]: JsonValue };
export type OperationDocument = JsonObject | null;

// Keep the original JSON keys, including unknown versioned extensions, during validation.
const VALUE = z.custom<JsonValue>((input) => JSON_VALUE.safeParse(input).success);
const DELTA = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("value"),
    path: z.array(STEP),
    before: VALUE.optional(),
    after: VALUE.optional(),
  }),
  z.strictObject({
    kind: z.literal("splice"),
    path: z.array(STEP),
    offset: z.number().int().nonnegative(),
    before: z.array(VALUE),
    after: z.array(VALUE),
  }),
]);

const PATCH = z.strictObject({ before: REVISION, after: REVISION, changes: z.array(DELTA).min(1) });
const REPLAY = z.strictObject({
  operationId: IdSchema,
  action: z.enum(["undo", "redo"]),
});
const RECORD = z.strictObject({
  version: z.literal(1),
  id: IdSchema,
  objectId: IdSchema,
  author: z.enum(["user", "agent"]),
  groupId: IdSchema,
  turnId: IdSchema.optional(),
  replay: REPLAY.optional(),
  ts: z.iso.datetime({ offset: true }),
  patch: PATCH,
});

export type OperationPatch = z.output<typeof PATCH>;
export type OperationRecord = z.output<typeof RECORD>;
type Delta = z.output<typeof DELTA>;

export interface OperationInput {
  objectId: string;
  author: OperationRecord["author"];
  operationId?: string;
  groupId?: string;
  turnId?: string;
  replay?: OperationRecord["replay"];
  /** Complete versioned disk document, including preserved extensions. Null means absent. */
  before: OperationDocument;
  after: OperationDocument;
}

interface OperationOptions {
  now?: () => Date;
  retention?: Partial<typeof DEFAULT_RETENTION>;
}

export interface RecoveredOperation {
  objectId: string;
  status: "finalized" | "discarded" | "conflict";
  error?: string;
}

function normalize(document: OperationDocument): OperationDocument {
  return JSON.parse(toStableJson(document)) as OperationDocument;
}

export function operationRevision(document: OperationDocument): string {
  return createHash("sha256").update(toStableJson(document)).digest("hex");
}

function isMap(value: JsonValue | undefined): value is JsonObject {
  return value !== null && typeof value === "object" && !Array.isArray(value);
}

function deltas(
  before: JsonValue | undefined,
  after: JsonValue | undefined,
  at: Delta["path"],
  changes: Delta[],
) {
  if (isDeepStrictEqual(before, after)) return;
  if (isMap(before) && isMap(after)) {
    for (const key of new Set([...Object.keys(before), ...Object.keys(after)])) {
      deltas(
        Object.hasOwn(before, key) ? before[key] : undefined,
        Object.hasOwn(after, key) ? after[key] : undefined,
        [...at, key],
        changes,
      );
    }
  } else if (Array.isArray(before) && Array.isArray(after)) {
    if (before.length === after.length) {
      before.forEach((value, index) => deltas(value, after[index], [...at, index], changes));
    } else {
      // An append/removal on a big deck records only the changed run, not the entire deck.
      let first = 0;
      while (
        first < Math.min(before.length, after.length) &&
        isDeepStrictEqual(before[first], after[first])
      )
        first++;
      let leftEnd = before.length;
      let rightEnd = after.length;
      while (
        leftEnd > first &&
        rightEnd > first &&
        isDeepStrictEqual(before[leftEnd - 1], after[rightEnd - 1])
      ) {
        leftEnd--;
        rightEnd--;
      }
      changes.push({
        kind: "splice",
        path: at,
        offset: first,
        before: before.slice(first, leftEnd),
        after: after.slice(first, rightEnd),
      });
    }
  } else {
    changes.push({
      kind: "value",
      path: at,
      ...(before !== undefined ? { before } : {}),
      ...(after !== undefined ? { after } : {}),
    });
  }
}

export function makeOperationPatch(
  before: OperationDocument,
  after: OperationDocument,
): OperationPatch | null {
  const changes: Delta[] = [];
  const old = normalize(before);
  const next = normalize(after);
  deltas(old, next, [], changes);
  return changes.length
    ? { before: operationRevision(old), after: operationRevision(next), changes }
    : null;
}

function lookup(document: JsonValue, steps: Delta["path"]): JsonValue {
  let value = document;
  for (const step of steps) {
    const child =
      Array.isArray(value) && typeof step === "number"
        ? value[step]
        : isMap(value) && typeof step === "string" && Object.hasOwn(value, step)
          ? value[step]
          : undefined;
    if (child === undefined) throw new ConflictError("The operation patch path does not exist.");
    value = child;
  }
  return value;
}

/** Strict compare-and-apply: undo must not overwrite a newer edit, including one outside the patch. */
export function applyOperationPatch(
  document: OperationDocument,
  raw: OperationPatch,
  direction: "forward" | "backward" = "forward",
): OperationDocument {
  const patch = PATCH.parse(raw);
  const from = direction === "forward" ? "before" : "after";
  const to = direction === "forward" ? "after" : "before";
  let next = normalize(document);
  if (operationRevision(next) !== patch[from])
    throw new ConflictError("The object changed after this operation.");
  const changes = direction === "forward" ? patch.changes : [...patch.changes].reverse();
  for (const change of changes) {
    if (change.kind === "splice") {
      const array = lookup(next, change.path);
      if (!Array.isArray(array) || change.offset + change[from].length > array.length)
        throw new ConflictError("The operation patch does not match the array.");
      // Array sizes allowed by object schemas are below JavaScript's argument limit.
      array.splice(change.offset, change[from].length, ...structuredClone(change[to]));
      continue;
    }
    const key = change.path.at(-1);
    const value = structuredClone(change[to]);
    if (key === undefined) {
      if (value !== null && !isMap(value))
        throw new ConflictError("The operation has an invalid document.");
      next = value;
      continue;
    }
    const parent = lookup(next, change.path.slice(0, -1));
    if (
      Array.isArray(parent) &&
      typeof key === "number" &&
      key < parent.length &&
      value !== undefined
    ) {
      parent[key] = value;
    } else if (isMap(parent) && typeof key === "string") {
      if (value === undefined) Reflect.deleteProperty(parent, key);
      else
        Object.defineProperty(parent, key, {
          value,
          configurable: true,
          writable: true,
          enumerable: true,
        });
    } else {
      throw new ConflictError("The operation patch has an invalid path.");
    }
  }
  if (operationRevision(next) !== patch[to])
    throw new ConflictError("The operation patch failed its revision check.");
  return next;
}

function syncDirectory(directory: string): void {
  // Node cannot open a directory for fsync on Windows. Atomic replacement and file fsync still apply.
  if (process.platform === "win32") return;
  const handle = fs.openSync(directory, "r");
  try {
    fs.fsyncSync(handle);
  } finally {
    fs.closeSync(handle);
  }
}

function requireDirectory(directory: string, optional = false): boolean {
  const info = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (optional && !info) return false;
  if (!info?.isDirectory()) throw new ConflictError("Operation storage requires a real directory.");
  return true;
}

function readRegular(file: string): Buffer | null {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info) return null;
  if (!info.isFile()) throw new ConflictError("Operation storage requires a regular file.");
  return fs.readFileSync(file);
}

function parseRecord(raw: string): OperationRecord {
  try {
    return RECORD.parse(JSON.parse(raw));
  } catch {
    throw new ConflictError("Operation history contains a malformed entry.");
  }
}

function readDocument(file: string, objectId: string): OperationDocument {
  const raw = readManagedFile(file);
  if (raw === null) return null;
  try {
    const document = JSON.parse(raw) as JsonValue;
    if (isMap(document) && document.id === objectId) return document;
  } catch {
    // Keep invalid disk bytes and the pending intent available for manual recovery.
  }
  throw new ConflictError("The object's disk file does not match its operation history.");
}

function safeObjectId(id: string): void {
  // Windows device names are reserved even with an extension.
  if (
    !isId(id) ||
    (process.platform === "win32" && /^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id))
  )
    throw new ValidationError("Invalid operation object ID.");
}

interface DiskHistory {
  records: OperationRecord[];
  partial: Buffer;
  completeLength: number;
}

const line = (operation: OperationRecord) => Buffer.from(`${JSON.stringify(operation)}\n`);

/**
 * Per-subject write-ahead operation log. Use the same root SQLite file for every writer;
 * its immediate transaction serializes synchronous commits across processes. A pending
 * intent survives crashes independently of the database transaction and is replayed against
 * the canonical object file. Call recover before populating caches at startup.
 */
export class OperationLog {
  readonly #dir: string;
  readonly #ops: string;
  readonly #objects: string;
  readonly #db: Db;
  readonly #now: () => Date;
  readonly #retention: typeof DEFAULT_RETENTION;

  constructor(subjectDir: string, db: Db, options: OperationOptions = {}) {
    this.#dir = path.resolve(subjectDir);
    this.#ops = path.join(this.#dir, "ops");
    this.#objects = path.join(this.#dir, "objects");
    this.#db = db;
    this.#now = options.now ?? (() => new Date());
    this.#retention = { ...DEFAULT_RETENTION, ...options.retention };
    if (
      !Number.isSafeInteger(this.#retention.maxEntries) ||
      this.#retention.maxEntries < 1 ||
      !Number.isSafeInteger(this.#retention.maxAgeMs) ||
      this.#retention.maxAgeMs < 1
    )
      throw new ValidationError("Operation retention limits must be positive integers.");
  }

  commit(input: OperationInput): OperationRecord | null {
    safeObjectId(input.objectId);
    const id = input.operationId ?? randomUUID();
    if (
      !isId(id) ||
      (input.groupId !== undefined && !isId(input.groupId)) ||
      (input.turnId !== undefined && !isId(input.turnId))
    )
      throw new ValidationError("Invalid operation, group, or turn ID.");
    if (
      [input.before, input.after].some(
        (document) => document !== null && document.id !== input.objectId,
      )
    )
      throw new ValidationError("Operation document ID does not match the object ID.");

    const patch = makeOperationPatch(input.before, input.after);
    const timestamp = this.#now().toISOString();
    return this.#db
      .transaction(() => {
        requireDirectory(this.#dir);
        this.#recoverOne(input.objectId);
        const objectFile = this.#objectFile(input.objectId);
        const actual = operationRevision(readDocument(objectFile, input.objectId));
        if (!patch) {
          if (actual !== operationRevision(input.before))
            throw new ConflictError("The object changed on disk.");
          return null;
        }
        const operation = RECORD.parse({
          version: 1,
          id,
          objectId: input.objectId,
          author: input.author,
          groupId: input.groupId ?? input.turnId ?? id,
          ...(input.turnId === undefined ? {} : { turnId: input.turnId }),
          ...(input.replay === undefined ? {} : { replay: input.replay }),
          ts: timestamp,
          patch,
        });
        const history = this.#readHistory(input.objectId);
        const prior = history.records.find((entry) => entry.id === id);
        if (prior) {
          if (actual === patch.after && isDeepStrictEqual(prior, { ...operation, ts: prior.ts }))
            return prior;
          throw new ConflictError(
            "This operation ID already describes a different or superseded edit.",
          );
        }
        if (actual !== patch.before) throw new ConflictError("The object changed on disk.");
        this.#ensure(this.#ops);
        writeFileAtomic(this.#pendingFile(input.objectId), line(operation));
        syncDirectory(this.#ops);
        if (operationRevision(readDocument(objectFile, input.objectId)) !== patch.before)
          throw new ConflictError("The object changed while preparing this operation.");
        if (input.after === null) fs.unlinkSync(objectFile);
        else {
          this.#ensure(this.#objects);
          writeFileAtomic(objectFile, toStableJson(input.after));
        }
        syncDirectory(this.#objects);
        this.#finalize(operation, history);
        return operation;
      })
      .immediate();
  }

  /** Check a reviewed operation after resolving any interrupted write for this object. */
  hasCommittedOperation(objectId: string, operationId: string): boolean {
    safeObjectId(objectId);
    return this.#db
      .transaction(() => {
        requireDirectory(this.#dir);
        this.#recoverOne(objectId);
        return this.#readHistory(objectId).records.some(({ id }) => id === operationId);
      })
      .immediate();
  }

  /** Newest commits last. Never expose a partial append until its intent has been recovered. */
  history(objectId: string): OperationRecord[] {
    safeObjectId(objectId);
    return this.#db
      .transaction(() => {
        requireDirectory(this.#dir);
        return this.#retained(this.#readHistory(objectId).records);
      })
      .immediate();
  }

  recover(): RecoveredOperation[] {
    return this.#db
      .transaction(() => {
        requireDirectory(this.#dir);
        if (!requireDirectory(this.#ops, true)) return [];
        const pending = fs.readdirSync(this.#ops).flatMap((name) => {
          const id = /^\.([A-Za-z0-9_-]{1,40})\.pending\.json$/.exec(name)?.[1];
          return id && isId(id) ? [id] : [];
        });
        return pending.map((objectId): RecoveredOperation => {
          try {
            const status = this.#recoverOne(objectId);
            return { objectId, status: status ?? "discarded" };
          } catch (error) {
            if (!(error instanceof ConflictError) && !(error instanceof SyntaxError)) throw error;
            return { objectId, status: "conflict", error: error.message };
          }
        });
      })
      .immediate();
  }

  #objectFile(id: string): string {
    requireDirectory(this.#objects, true);
    return safeJoin(this.#objects, `${id}.json`);
  }

  #logFile(id: string): string {
    requireDirectory(this.#ops, true);
    return safeJoin(this.#ops, `${id}.jsonl`);
  }

  #pendingFile(id: string): string {
    requireDirectory(this.#ops, true);
    return safeJoin(this.#ops, `.${id}.pending.json`);
  }

  #ensure(dir: string): void {
    if (!requireDirectory(dir, true)) {
      fs.mkdirSync(dir, { mode: 0o700 });
      syncDirectory(this.#dir);
    }
  }

  #readHistory(objectId: string, pending?: OperationRecord): DiskHistory {
    const raw = readRegular(this.#logFile(objectId)) ?? Buffer.alloc(0);
    const completeLength = raw.lastIndexOf(0x0a) + 1;
    const partial = raw.subarray(completeLength);
    if (partial.length && (!pending || !line(pending).subarray(0, partial.length).equals(partial)))
      throw new ConflictError("Operation history has an unrecognized partial entry.");
    const text = new TextDecoder("utf-8", { fatal: true }).decode(raw.subarray(0, completeLength));
    const records = text ? text.slice(0, -1).split("\n").map(parseRecord) : [];
    if (
      records.some((entry) => entry.objectId !== objectId) ||
      new Set(records.map((entry) => entry.id)).size !== records.length
    )
      throw new ConflictError("Operation history has a mismatched or duplicate entry.");
    return { records, partial, completeLength };
  }

  #retained(records: OperationRecord[]): OperationRecord[] {
    const cutoff = this.#now().getTime() - this.#retention.maxAgeMs;
    return records.filter(({ ts }) => Date.parse(ts) >= cutoff).slice(-this.#retention.maxEntries);
  }

  #clear(objectId: string): void {
    fs.unlinkSync(this.#pendingFile(objectId));
    syncDirectory(this.#ops);
  }

  #truncate(file: string, length: number): void {
    // Windows append-only descriptors cannot truncate even while the writer lock is held.
    const descriptor = fs.openSync(file, "r+");
    try {
      fs.ftruncateSync(descriptor, length);
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
  }

  #finalize(operation: OperationRecord, history: DiskHistory): void {
    const file = this.#logFile(operation.objectId);
    const existing = history.records.find((entry) => entry.id === operation.id);
    if (existing && !isDeepStrictEqual(existing, operation))
      throw new ConflictError("The operation journal conflicts with existing history.");
    if (history.partial.length) this.#truncate(file, history.completeLength);
    const descriptor = fs.openSync(file, "a", 0o600);
    try {
      if (!existing) fs.writeFileSync(descriptor, line(operation));
      fs.fsyncSync(descriptor);
    } finally {
      fs.closeSync(descriptor);
    }
    const all = existing ? history.records : [...history.records, operation];
    const retained = this.#retained(all);
    if (retained.length !== all.length) writeFileAtomic(file, Buffer.concat(retained.map(line)));
    syncDirectory(this.#ops);
    this.#clear(operation.objectId);
  }

  #recoverOne(objectId: string): RecoveredOperation["status"] | null {
    safeObjectId(objectId);
    const raw = readRegular(this.#pendingFile(objectId));
    if (!raw) return null;
    const operation = parseRecord(raw.toString("utf8"));
    if (operation.objectId !== objectId)
      throw new ConflictError("The operation intent does not match its object.");
    const history = this.#readHistory(objectId, operation);
    const actual = operationRevision(readDocument(this.#objectFile(objectId), objectId));
    if (actual === operation.patch.after) {
      this.#finalize(operation, history);
      return "finalized";
    }
    if (
      actual === operation.patch.before &&
      !history.records.some(({ id }) => id === operation.id)
    ) {
      if (history.partial.length) this.#truncate(this.#logFile(objectId), history.completeLength);
      this.#clear(objectId);
      return "discarded";
    }
    throw new ConflictError(
      "The object changed during operation recovery. Its data and history were preserved.",
    );
  }
}
