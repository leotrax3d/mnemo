import { queryOptions } from "@tanstack/react-query";
import { ApiError, api, qk, queryClient } from "@/lib/api";

export type HistoryAction = "undo" | "redo";

export interface HistoryEntry {
  id: string;
  author: "user" | "agent";
  groupId: string;
  turnId?: string;
  replay?: { action: HistoryAction; operationId: string };
  ts: string;
  beforeRevision: string;
  afterRevision: string;
}

export interface ObjectHistory {
  revision: string;
  exists: boolean;
  /** Newest first, as returned by the server. */
  operations: HistoryEntry[];
}

function objectPath(subject: string, object: string): string {
  return "/subjects/" + encodeURIComponent(subject) + "/objects/" + encodeURIComponent(object);
}

export function objectHistoryQuery(subject: string, object: string) {
  return queryOptions({
    queryKey: qk.objectHistory(subject, object),
    queryFn: () => api<ObjectHistory>("GET", objectPath(subject, object) + "/history"),
    retry: false,
    staleTime: 0,
  });
}

/** Rebuild available actions from persisted replay markers. A gap in disk revisions invalidates
 * earlier candidates. Equal digests alone do not turn a manual edit into an undo. */
export function historyActions(history: ObjectHistory): {
  undo?: HistoryEntry;
  redo?: HistoryEntry;
} {
  if (history.operations[0]?.afterRevision !== history.revision) return {};
  const undo: HistoryEntry[] = [];
  const redo: HistoryEntry[] = [];
  const seen = new Map<string, HistoryEntry>();
  let revision: string | undefined;

  for (const entry of [...history.operations].reverse()) {
    if (revision && revision !== entry.beforeRevision) {
      undo.length = 0;
      redo.length = 0;
    }
    revision = entry.afterRevision;
    if (!entry.replay) {
      undo.push(entry);
      redo.length = 0;
    } else {
      const { action, operationId } = entry.replay;
      const [from, to] = action === "undo" ? [undo, redo] : [redo, undo];
      const target = seen.get(operationId);
      if (from.at(-1)?.id !== operationId) {
        undo.length = 0;
        redo.length = 0;
      } else {
        from.pop();
      }
      if (target) to.push(target);
    }
    seen.set(entry.id, entry);
  }

  const undoEntry = undo.at(-1);
  const redoEntry = redo.at(-1);
  return {
    ...(undoEntry?.afterRevision === history.revision ? { undo: undoEntry } : {}),
    ...(redoEntry?.beforeRevision === history.revision ? { redo: redoEntry } : {}),
  };
}

const inFlight = new Set<string>();

/** If an on-screen action supplied a revision, keep it and let the server detect conflicts. */
export async function replayHistory(
  subject: string,
  object: string,
  action: HistoryAction,
  visibleHistory?: ObjectHistory,
): Promise<boolean | null> {
  const path = objectPath(subject, object);
  if (inFlight.has(path)) return null;
  inFlight.add(path);
  try {
    const query = objectHistoryQuery(subject, object);
    const history = visibleHistory ?? (await queryClient.fetchQuery(query));
    const target = historyActions(history)[action];
    if (!target) return false;
    try {
      await api("POST", path + "/" + action, {
        operationId: target.id,
        expectedRevision: history.revision,
      });
    } catch (error) {
      if (error instanceof ApiError && error.status === 409) {
        await queryClient.invalidateQueries({ queryKey: query.queryKey });
      }
      throw error;
    }
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: query.queryKey }),
      queryClient.invalidateQueries({ queryKey: qk.object(subject, object) }),
      queryClient.invalidateQueries({ queryKey: qk.objects(subject) }),
      queryClient.invalidateQueries({ queryKey: qk.srs(subject, object) }),
      queryClient.invalidateQueries({ queryKey: qk.overview }),
    ]);
    return true;
  } finally {
    inFlight.delete(path);
  }
}
