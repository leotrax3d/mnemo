import { watch, type FSWatcher } from "chokidar";
import path from "node:path";
import { isTempFile } from "./fs-utils.js";
import type { Store } from "./store.js";

export interface WatcherOptions {
  /** ms a file must stay unchanged before it's read. Sync tools write in bursts. */
  stabilityMs?: number;
  /** Use stat polling (network drives, some CI file systems). */
  usePolling?: boolean;
  onError?: (err: unknown) => void;
  beforeReconcile?: (file: string) => Promise<void>;
}

/**
 * Watches `<dataRoot>/workspaces` for edits made outside Mnemo (Syncthing, Nextcloud, an
 * editor) and lets the store reconcile them. Resolves once the initial scan is done.
 */
export async function startWatcher(store: Store, opts: WatcherOptions = {}): Promise<FSWatcher> {
  const root = store.workspacesDir;
  const relevant = (file: string): boolean => {
    if (isTempFile(file)) return false;
    const parts = path.relative(root, file).split(path.sep).filter(Boolean);
    if (parts.length <= 1) return true;
    if (parts[0]?.startsWith(".")) return false;
    if (parts.length === 2) return parts[1] === store.metadataFile || parts[1] === "objects";
    return parts.length === 3 && parts[1] === "objects" && parts[2]?.endsWith(".json") === true;
  };
  const watcher = watch(root, {
    ignoreInitial: true,
    depth: 2,
    usePolling: opts.usePolling ?? false,
    interval: 100,
    awaitWriteFinish: { stabilityThreshold: opts.stabilityMs ?? 150, pollInterval: 25 },
    ignored: (file) => !relevant(file),
  });
  const handle = async (file: string) => {
    const absolute = path.resolve(file);
    try {
      await opts.beforeReconcile?.(absolute);
    } catch (err) {
      opts.onError?.(err);
    }
    try {
      store.reconcilePath(absolute);
    } catch (err) {
      opts.onError?.(err);
    }
  };
  for (const ev of ["add", "change", "unlink", "addDir", "unlinkDir"] as const)
    watcher.on(ev, handle);
  watcher.on("error", (err) => opts.onError?.(err));
  await new Promise<void>((resolve) => watcher.once("ready", () => resolve()));
  return watcher;
}
