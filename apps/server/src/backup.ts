import Database from "better-sqlite3";
import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { ConflictError, NotFoundError, ValidationError } from "@mnemo/core";
import type { Db } from "./storage/db.js";
import { isInside, isTempFile, safeJoin } from "./storage/fs-utils.js";

const DATABASE = "mnemo.db";
const MANIFEST = "manifest.json";
const CONTENTS = "data";
const SNAPSHOT_ID = /^backup-\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}\.\d{3}Z-[a-f0-9-]{36}$/;
const reasonSchema = z.enum(["manual", "daily", "before-migration", "before-update"]);
const manifestSchema = z.strictObject({
  version: z.literal(1),
  id: z.string().regex(SNAPSHOT_ID),
  createdAt: z.iso.datetime({ precision: 3 }),
  reason: reasonSchema,
  hasDatabase: z.boolean(),
});

export type BackupReason = z.output<typeof reasonSchema>;
type BackupManifest = z.output<typeof manifestSchema>;
export type BackupInfo = Pick<BackupManifest, "id" | "createdAt" | "reason">;

export interface BackupOptions {
  dataRoot: string;
  directory?: string;
  db?: Db;
  now?: () => Date;
  daily?: number;
  weekly?: number;
}

function info({ id, createdAt, reason }: BackupManifest): BackupInfo {
  return { id, createdAt, reason };
}

function missing(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "ENOENT";
}

function weekKey(iso: string): string {
  const day = new Date(iso);
  day.setUTCDate(day.getUTCDate() - ((day.getUTCDay() + 6) % 7));
  return day.toISOString().slice(0, 10);
}

/** Keep the most recent daily and weekly snapshots. User and upgrade snapshots stay until removed. */
function expired(
  manifests: readonly BackupManifest[],
  daily: number,
  weekly: number,
): BackupManifest[] {
  const days = new Set<string>();
  const weeks = new Set<string>();
  const stale: BackupManifest[] = [];
  for (const manifest of manifests) {
    if (manifest.reason !== "daily") continue;
    const day = manifest.createdAt.slice(0, 10);
    const week = weekKey(manifest.createdAt);
    const keepDay = days.size < daily && !days.has(day);
    const keepWeek = weeks.size < weekly && !weeks.has(week);
    if (keepDay) days.add(day);
    if (keepWeek) weeks.add(week);
    if (!keepDay && !keepWeek) stale.push(manifest);
  }
  return stale;
}

async function copyTree(
  source: string,
  destination: string,
  omit: (path: string, relative: string) => boolean,
  relative = "",
  strict = false,
): Promise<void> {
  const entries = await fs.readdir(source, { withFileTypes: true });
  for (const entry of entries) {
    const subpath = path.join(relative, entry.name);
    const input = safeJoin(source, entry.name);
    const output = safeJoin(destination, entry.name);
    if (omit(input, subpath)) continue;
    try {
      if (entry.isDirectory() && !entry.isSymbolicLink()) {
        await fs.mkdir(output, { mode: 0o700 });
        await copyTree(input, output, omit, subpath, strict);
      } else if (entry.isFile() && !entry.isSymbolicLink()) {
        await fs.copyFile(input, output);
      } else if (strict) {
        throw new ValidationError("Backup data contains an unsupported file or link");
      }
    } catch (error) {
      // A source deleted concurrently belongs to the running data root, not the staged copy.
      if (strict || !missing(error)) throw error;
    }
  }
}

function retention(value: number | undefined, fallback: number): number {
  if (value === undefined) return fallback;
  if (!Number.isSafeInteger(value) || value < 0)
    throw new ValidationError("Backup retention must be a non-negative integer");
  return value;
}

/** Local snapshots with a SQLite online backup and staged publication. */
export class BackupStore {
  readonly directory: string;
  readonly #options: BackupOptions;
  readonly #now: () => Date;
  readonly #daily: number;
  readonly #weekly: number;
  #queue: Promise<unknown> = Promise.resolve();

  constructor(options: BackupOptions) {
    this.#options = options;
    this.directory = path.resolve(options.directory ?? path.join(options.dataRoot, "backups"));
    this.#now = options.now ?? (() => new Date());
    this.#daily = retention(options.daily, 7);
    this.#weekly = retention(options.weekly, 4);
  }

  async #all(directory: string): Promise<BackupManifest[]> {
    const entries = await fs.readdir(directory, { withFileTypes: true }).catch((error: unknown) => {
      if (missing(error)) return [];
      throw error;
    });
    const valid: BackupManifest[] = [];
    for (const entry of entries) {
      if (!entry.isDirectory() || entry.isSymbolicLink() || !SNAPSHOT_ID.test(entry.name)) continue;
      const file = safeJoin(directory, entry.name, MANIFEST);
      try {
        const stat = await fs.lstat(file);
        if (!stat.isFile() || stat.size > 4096) continue;
        const parsed = manifestSchema.safeParse(JSON.parse(await fs.readFile(file, "utf8")));
        if (parsed.success && parsed.data.id === entry.name) valid.push(parsed.data);
      } catch (error) {
        if (!missing(error) && !(error instanceof SyntaxError)) throw error;
      }
    }
    return valid.sort((a, b) => b.createdAt.localeCompare(a.createdAt) || b.id.localeCompare(a.id));
  }

  async list(): Promise<BackupInfo[]> {
    return (await this.#all(this.directory)).map(info);
  }

  #serial<T>(work: () => Promise<T>): Promise<T> {
    const pending = this.#queue.then(work, work);
    this.#queue = pending;
    return pending;
  }

  create(reason: BackupReason = "manual"): Promise<BackupInfo> {
    return this.#serial(() => this.#create(reason));
  }

  createIfDue(): Promise<BackupInfo | null> {
    return this.#serial(async () => {
      if (this.#daily === 0 && this.#weekly === 0) return null;
      const today = this.#now().toISOString().slice(0, 10);
      if (
        (await this.#all(this.directory)).some((snapshot) => snapshot.createdAt.startsWith(today))
      )
        return null;
      return this.#create("daily");
    });
  }

  async #create(reason: BackupReason): Promise<BackupInfo> {
    if (reason === "daily" && this.#daily === 0 && this.#weekly === 0)
      throw new ValidationError("Daily backups are disabled");
    const root = await fs.realpath(this.#options.dataRoot);
    if (isInside(this.directory, root))
      throw new ValidationError("Backup storage must not contain the Mnemo data folder");
    await fs.mkdir(this.directory, { recursive: true, mode: 0o700 });
    const directory = await fs.realpath(this.directory);
    if (isInside(directory, root))
      throw new ValidationError("Backup storage must not contain the Mnemo data folder");

    const createdAt = this.#now().toISOString();
    const id = `backup-${createdAt.replaceAll(":", "-")}-${randomUUID()}`;
    const staged = await fs.mkdtemp(safeJoin(directory, ".backup-"));
    try {
      const destination = safeJoin(staged, CONTENTS);
      await fs.mkdir(destination, { mode: 0o700 });
      const hasDatabase = await this.#copyDatabase(root, destination);
      await copyTree(
        root,
        destination,
        (file, relative) =>
          isInside(directory, file) ||
          relative === DATABASE ||
          relative === `${DATABASE}-wal` ||
          relative === `${DATABASE}-shm` ||
          relative === `${DATABASE}-journal` ||
          relative === "api.json" ||
          isTempFile(file),
      );
      const manifest: BackupManifest = { version: 1, id, createdAt, reason, hasDatabase };
      await fs.writeFile(safeJoin(staged, MANIFEST), JSON.stringify(manifest) + "\n", {
        mode: 0o600,
      });
      await fs.rename(staged, safeJoin(directory, id));
      for (const snapshot of expired(await this.#all(directory), this.#daily, this.#weekly)) {
        // Only complete snapshots with a validated manifest and generated ID are rotated.
        await fs.rm(safeJoin(directory, snapshot.id), {
          recursive: true,
          force: true,
          maxRetries: 3,
        });
      }
      return info(manifest);
    } finally {
      await fs.rm(staged, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  async #copyDatabase(root: string, destination: string): Promise<boolean> {
    const existing = this.#options.db;
    const target = safeJoin(destination, DATABASE);
    if (existing) {
      await existing.backup(target);
      return true;
    }
    const file = safeJoin(root, DATABASE);
    const stat = await fs.lstat(file).catch((error: unknown) => {
      if (missing(error)) return undefined;
      throw error;
    });
    if (!stat) return false;
    if (!stat.isFile()) throw new ValidationError("Mnemo database must be a regular file");
    const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 5000 });
    try {
      await db.backup(target);
      return true;
    } finally {
      db.close();
    }
  }

  restore(id: string, destination: string): Promise<string> {
    return this.#serial(async () => {
      if (!SNAPSHOT_ID.test(id)) throw new ValidationError("Invalid backup ID");
      const directory = await fs.realpath(this.directory).catch((error: unknown) => {
        if (missing(error)) throw new NotFoundError("Backup not found");
        throw error;
      });
      const manifest = (await this.#all(directory)).find((backup) => backup.id === id);
      if (!manifest) throw new NotFoundError("Backup not found");
      const source = safeJoin(directory, id, CONTENTS);
      if (!(await fs.lstat(source)).isDirectory())
        throw new ValidationError("Backup data must be a directory");

      const resolved = path.resolve(destination);
      const parent = await fs.realpath(path.dirname(resolved));
      const fresh = safeJoin(parent, path.basename(resolved));
      const root = await fs.realpath(this.#options.dataRoot).catch((error: unknown) => {
        if (missing(error)) return path.resolve(this.#options.dataRoot);
        throw error;
      });
      if (isInside(directory, fresh) || isInside(root, fresh))
        throw new ValidationError("Restore into a new folder outside the data and backup folders");
      try {
        await fs.mkdir(fresh, { mode: 0o700 });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "EEXIST")
          throw new ConflictError("Restore destination already exists");
        throw error;
      }
      try {
        await copyTree(source, fresh, () => false, "", true);
        if (manifest.hasDatabase) this.#checkDatabase(fresh);
        return fresh;
      } catch (error) {
        await fs.rm(fresh, { recursive: true, force: true, maxRetries: 3 });
        throw error;
      }
    });
  }

  #checkDatabase(directory: string): void {
    const db = new Database(safeJoin(directory, DATABASE), { readonly: true, fileMustExist: true });
    try {
      if (db.pragma("quick_check", { simple: true }) !== "ok")
        throw new ValidationError("The backup database failed its integrity check");
    } finally {
      db.close();
    }
  }
}
