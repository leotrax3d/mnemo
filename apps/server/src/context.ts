import { ConflictError, createScheduler, type SchedulerOptions } from "@mnemo/core";
import type { FSWatcher } from "chokidar";
import fs from "node:fs";
import path from "node:path";
import { ItemRemovalProposals } from "./agents/item-removal-proposals.js";
import { AgentService, type ProvidersFactory } from "./agents/service.js";
import { BackupStore, type BackupInfo } from "./backup.js";
import { readBackupSettings } from "./backup-settings.js";
import { EventBus } from "./events.js";
import { IngestService, type IngestServiceOptions } from "./ingest/service.js";
import { Plugins } from "./plugins.js";
import { ReviewService } from "./reviews.js";
import { openDb, readDatabaseVersion, SCHEMA_VERSION, type Db } from "./storage/db.js";
import { applyFileMigrations, planFileMigrations } from "./storage/file-migrations.js";
import { SessionIndex } from "./storage/sessions.js";
import { AssetStore } from "./storage/assets.js";
import { SourceStore } from "./storage/sources.js";
import {
  migrateLegacySubjects,
  SUBJECT_STRUCTURE_FILE,
  SUBJECTS_DIR,
} from "./storage/subject-migration.js";
import { SubjectRegistry } from "./storage/subject-registry.js";
import { StudyService } from "./study.js";
import { Store, type LoadReport } from "./storage/store.js";
import { startWatcher, type WatcherOptions } from "./storage/watcher.js";

export interface ContextOptions {
  dataRoot: string;
  /** The legacy layout remains available for pre-cutover migration fixtures. */
  subjectLayout?: boolean;
  now?: () => Date;
  /** Watch files for external edits. Default true. */
  watch?: boolean | WatcherOptions;
  scheduler?: SchedulerOptions;
  /** Replace the real agent providers (tests). */
  providers?: ProvidersFactory;
  /** Replace the ingest transcriber and fetch (tests). */
  transcriber?: IngestServiceOptions["transcriber"];
  fetch?: IngestServiceOptions["fetch"];
}

/** Everything a running server needs, wired together. */
export interface AppContext {
  dataRoot: string;
  db: Db;
  bus: EventBus;
  store: Store;
  sources: SourceStore;
  assets: AssetStore;
  reviews: ReviewService;
  study: StudyService;
  sessions: SessionIndex;
  agents: AgentService;
  /** Review queue for agent changes that need the user's approval. */
  proposals: ItemRemovalProposals;
  ingest: IngestService;
  plugins: Plugins;
  readonly backups: BackupStore;
  now: () => Date;
  scheduler: ReturnType<typeof createScheduler>;
  loadReport: LoadReport;
  close(): Promise<void>;
}

export const DB_FILE = "mnemo.db";

export async function createContext(opts: ContextOptions): Promise<AppContext> {
  const dataRoot = path.resolve(opts.dataRoot);
  const now = opts.now ?? (() => new Date());
  const useSubjects = opts.subjectLayout !== false;
  if (
    !useSubjects &&
    fs.existsSync(path.join(dataRoot, SUBJECTS_DIR)) &&
    fs.existsSync(path.join(dataRoot, SUBJECT_STRUCTURE_FILE))
  ) {
    throw new ConflictError("This data folder already uses subject storage");
  }
  const database = path.join(dataRoot, DB_FILE);
  const version = readDatabaseVersion(database);
  const oldDatabase = version !== null && version < SCHEMA_VERSION;
  let migrationBackup: Promise<BackupInfo> | undefined;
  const backupOnce = () => {
    migrationBackup ??= new BackupStore({ dataRoot, ...readBackupSettings(dataRoot), now }).create(
      "before-migration",
    );
    return migrationBackup;
  };
  if (useSubjects) await migrateLegacySubjects(dataRoot, { create: backupOnce });
  const subjects = useSubjects ? new SubjectRegistry(dataRoot, now) : undefined;
  const filesRoot = subjects?.directory ?? path.join(dataRoot, "workspaces");
  const plans = planFileMigrations(filesRoot, filesRoot, !subjects);
  if (oldDatabase || plans.length) await backupOnce();
  const db = openDb(database, oldDatabase ? version : undefined);
  const bus = new EventBus();
  const store = new Store({ dataRoot, db, bus, now, subjects });
  let recoveryIssues: LoadReport["invalid"];
  const blocked = new Set<string>();
  try {
    recoveryIssues = store.recoverOperations();
    for (const { file } of recoveryIssues) blocked.add(file);
    applyFileMigrations(
      filesRoot,
      plans.filter(({ file }) => !blocked.has(file)),
    );
  } catch (error) {
    db.close();
    throw error;
  }
  let backupKey: string | undefined;
  let backupStore: BackupStore;
  const backups = () => {
    const settings = readBackupSettings(dataRoot);
    const key = JSON.stringify(settings);
    if (key !== backupKey) {
      backupStore = new BackupStore({ dataRoot, ...settings, db, now });
      backupKey = key;
    }
    return backupStore;
  };
  const plugins = new Plugins(db, bus);
  await plugins.load(dataRoot);
  const loadReport = store.load();
  loadReport.invalid.push(...recoveryIssues);
  const scheduler = createScheduler(opts.scheduler);
  const reviews = new ReviewService({
    db,
    store,
    bus,
    now,
    scheduler,
    ...(opts.scheduler ? { schedulerOptions: opts.scheduler } : {}),
  });
  const study = new StudyService({ db, store, reviews, bus, now });
  const sessions = new SessionIndex(db);
  const sources = new SourceStore(store, now, db);
  sources.reindex();
  const assets = new AssetStore(store, sources);
  const proposals = new ItemRemovalProposals({ db, store, now });
  const agents = new AgentService({
    dataRoot,
    store,
    sessions,
    bus,
    now,
    sources,
    userChanges: (subjectId) => proposals.takeOutcomes(subjectId),
    ...(opts.providers ? { providers: opts.providers } : {}),
  });
  const ingest = new IngestService({
    store,
    sources,
    reviews,
    agents,
    bus,
    now,
    ...(opts.transcriber ? { transcriber: opts.transcriber } : {}),
    ...(opts.fetch ? { fetch: opts.fetch } : {}),
  });
  let watcher: FSWatcher | null = null;
  let migrationQueue: Promise<void> = Promise.resolve();
  if (opts.watch !== false) {
    watcher = await startWatcher(store, {
      ...(typeof opts.watch === "object" ? opts.watch : {}),
      beforeReconcile(changed) {
        const migration = migrationQueue.then(async () => {
          const plans = planFileMigrations(filesRoot, changed, !subjects).filter(
            ({ file }) => !blocked.has(file),
          );
          if (!plans.length) return;
          await backups().create("before-migration");
          applyFileMigrations(filesRoot, plans);
        });
        migrationQueue = migration.catch(() => undefined);
        return migration;
      },
    });
  }
  return {
    dataRoot,
    db,
    bus,
    store,
    sources,
    assets,
    reviews,
    study,
    sessions,
    agents,
    proposals,
    ingest,
    plugins,
    get backups() {
      return backups();
    },
    now,
    scheduler,
    loadReport,
    async close() {
      await ingest.close();
      await agents.close();
      await watcher?.close();
      await migrationQueue;
      db.close();
    },
  };
}
