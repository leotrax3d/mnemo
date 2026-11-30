import {
  SrsStateSchema,
  isDue,
  type PluginAttemptSummary,
  type SrsState,
  type WeakItem,
} from "@mnemo/core";
import type { AppContext } from "./context.js";

/**
 * Learning-mode plugins in shared stats, weak spots and the daily mix. Reads only the stored
 * outcomes (`plugin_attempts`) and FSRS states (`plugin_reviews`); never runs plugin code.
 */
type Ctx = Pick<AppContext, "db" | "plugins" | "scheduler">;

const WEAK_DAYS = 30;
/** Incorrect outcomes of one item within `WEAK_DAYS` that make it weak ("repeated"). */
export const PLUGIN_WEAK_MIN_FAILS = 2;

interface ReviewRow {
  plugin: string;
  objectId: string;
  itemId: string;
  state: string;
}

const key = (plugin: string, objectId: string, itemId: string) =>
  JSON.stringify([plugin, objectId, itemId]);

/** Titles of the objects of active plugins in a workspace; inactive plugins are skipped. */
function activeObjects(ctx: Ctx, workspace: string): Map<string, string> {
  const titles = new Map<string, string>();
  for (const status of ctx.plugins.list()) {
    if (status.status !== "active" || !status.manifest) continue;
    const name = status.manifest.name;
    try {
      for (const { id, title } of ctx.plugins.objects(workspace, name))
        titles.set(JSON.stringify([name, id]), title);
    } catch {
      // A plugin without a runtime description has no objects to schedule.
    }
  }
  return titles;
}

function parseState(raw: string): SrsState | undefined {
  try {
    const parsed = SrsStateSchema.safeParse(JSON.parse(raw));
    return parsed.success ? parsed.data : undefined;
  } catch {
    return undefined;
  }
}

/** Attempts per plugin since `sinceIso` in one workspace (or all when omitted), by name. */
export function pluginAttemptSummary(
  ctx: Pick<Ctx, "db">,
  sinceIso: string,
  workspace?: string,
): PluginAttemptSummary[] {
  return ctx.db
    .prepare(
      `SELECT plugin, COUNT(*) AS attempts, SUM(correct) AS correct, SUM(total) AS total
       FROM plugin_attempts WHERE created_at >= ? ${workspace === undefined ? "" : "AND workspace_id = ?"}
       GROUP BY plugin ORDER BY plugin`,
    )
    .all(
      ...(workspace === undefined ? [sinceIso] : [sinceIso, workspace]),
    ) as PluginAttemptSummary[];
}

function reviewRows(ctx: Ctx, workspace: string): ReviewRow[] {
  return ctx.db
    .prepare(
      `SELECT plugin, object_id AS objectId, item_id AS itemId, state FROM plugin_reviews
       WHERE workspace_id = ? ORDER BY plugin, object_id, item_id`,
    )
    .all(workspace) as ReviewRow[];
}

/** Already reviewed plugin items that are due now (unseen items stay in the plugin view). */
export function pluginDueReviews(
  ctx: Ctx,
  workspace: string,
  now: Date,
): { plugin: string; objectId: string; itemId: string; due: string }[] {
  const objects = activeObjects(ctx, workspace);
  return reviewRows(ctx, workspace).flatMap(({ plugin, objectId, itemId, state }) => {
    if (!objects.has(JSON.stringify([plugin, objectId]))) return [];
    const parsed = parseState(state);
    if (!parsed || parsed.phase === "new" || !isDue(parsed, now)) return [];
    return [{ plugin, objectId, itemId, due: parsed.due }];
  });
}

/** Score used to rank weak items, core and plugin alike. */
export function weakScore({ lapses, recentFails, recall }: WeakItem): number {
  return lapses + recentFails + (1 - recall) * 2;
}

/**
 * Plugin items with repeated incorrect attempt outcomes in the last 30 days or review lapses.
 */
export function pluginWeakItems(ctx: Ctx, workspace: string, now: Date): WeakItem[] {
  const objects = activeObjects(ctx, workspace);
  const since = new Date(now.getTime() - WEAK_DAYS * 86_400_000).toISOString();
  const outcomes = new Map<string, { fails: number; correct: number; total: number }>();
  const attempts = ctx.db
    .prepare(
      `SELECT plugin, object_id AS objectId, outcomes FROM plugin_attempts
       WHERE workspace_id = ? AND created_at >= ?`,
    )
    .all(workspace, since) as { plugin: string; objectId: string; outcomes: string }[];
  for (const { plugin, objectId, outcomes: raw } of attempts) {
    let items: unknown;
    try {
      items = JSON.parse(raw);
    } catch {
      continue;
    }
    if (!Array.isArray(items)) continue;
    for (const item of items as { id?: unknown; correct?: unknown }[]) {
      if (typeof item.id !== "string") continue;
      const k = key(plugin, objectId, item.id);
      const entry = outcomes.get(k) ?? { fails: 0, correct: 0, total: 0 };
      entry.total += 1;
      if (item.correct === true) entry.correct += 1;
      else entry.fails += 1;
      outcomes.set(k, entry);
    }
  }
  const states = new Map(
    reviewRows(ctx, workspace).map((row) => [key(row.plugin, row.objectId, row.itemId), row]),
  );
  const keys = new Set([...outcomes.keys(), ...states.keys()]);
  const items: WeakItem[] = [];
  for (const k of [...keys].sort()) {
    const [plugin = "", objectId = "", itemId = ""] = JSON.parse(k) as string[];
    const title = objects.get(JSON.stringify([plugin, objectId]));
    if (title === undefined) continue;
    const outcome = outcomes.get(k);
    const row = states.get(k);
    const state = row ? parseState(row.state) : undefined;
    const reviewed = state && state.phase !== "new" ? state : undefined;
    const lapses = reviewed?.lapses ?? 0;
    const recentFails = outcome?.fails ?? 0;
    if (recentFails < PLUGIN_WEAK_MIN_FAILS && lapses === 0) continue;
    const recall = reviewed
      ? ctx.scheduler.retrievability(reviewed, now)
      : outcome && outcome.total > 0
        ? outcome.correct / outcome.total
        : 0;
    items.push({
      objectId,
      itemId,
      direction: "fwd",
      text: `${title} · ${itemId}`.slice(0, 80),
      lapses,
      recall: Math.round(recall * 100) / 100,
      recentFails,
      plugin,
    });
  }
  return items;
}

/** Core and plugin weak items merged worst first, ties by plugin, object, item. */
export function mergeWeakItems(core: WeakItem[], plugin: WeakItem[], limit: number): WeakItem[] {
  return [...core, ...plugin]
    .map((item, index) => ({ item, index, score: weakScore(item) }))
    .sort(
      (a, b) =>
        b.score - a.score ||
        Number(Boolean(a.item.plugin)) - Number(Boolean(b.item.plugin)) ||
        a.index - b.index,
    )
    .slice(0, limit)
    .map(({ item }) => item);
}
