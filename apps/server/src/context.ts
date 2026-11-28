import { createScheduler, type SchedulerOptions } from "@mnemo/core";
import type { FSWatcher } from "chokidar";
import path from "node:path";
import { AgentService, type ProvidersFactory } from "./agents/service.js";
import { EventBus } from "./events.js";
import { IngestService, type IngestServiceOptions } from "./ingest/service.js";
import { Plugins } from "./plugins.js";
import { ReviewService } from "./reviews.js";
import { openDb, type Db } from "./storage/db.js";
import { SessionIndex } from "./storage/sessions.js";
import { AssetStore } from "./storage/assets.js";
import { SourceStore } from "./storage/sources.js";
import { StudyService } from "./study.js";
import { Store, type LoadReport } from "./storage/store.js";
import { startWatcher, type WatcherOptions } from "./storage/watcher.js";

export interface ContextOptions {
  dataRoot: string;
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
  ingest: IngestService;
  plugins: Plugins;
  now: () => Date;
  scheduler: ReturnType<typeof createScheduler>;
  loadReport: LoadReport;
  close(): Promise<void>;
}

export const DB_FILE = "mnemo.db";

export async function createContext(opts: ContextOptions): Promise<AppContext> {
  const dataRoot = path.resolve(opts.dataRoot);
  const db = openDb(path.join(dataRoot, DB_FILE));
  const bus = new EventBus();
  const plugins = new Plugins(db, bus);
  await plugins.load(dataRoot);
  const now = opts.now ?? (() => new Date());
  const store = new Store({ dataRoot, db, bus, now });
  const loadReport = store.load();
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
  const agents = new AgentService({
    dataRoot,
    store,
    sessions,
    bus,
    now,
    sources,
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
  if (opts.watch !== false) {
    watcher = await startWatcher(store, typeof opts.watch === "object" ? opts.watch : {});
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
    ingest,
    plugins,
    now,
    scheduler,
    loadReport,
    async close() {
      await ingest.close();
      await agents.close();
      await watcher?.close();
      db.close();
    },
  };
}
