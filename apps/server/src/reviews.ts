import {
  NotFoundError,
  SrsStateSchema,
  ValidationError,
  isReviewable,
  reviewUnits,
  type DailyStat,
  type Direction,
  type DueItem,
  FORECAST_DAYS,
  HEATMAP_DAYS,
  type DueQueue,
  type GlobalDueQueue,
  type Grade,
  type QueueItem,
  type StatsOverview,
  type WorkspaceDueSummary,
  type ReviewResult,
  type Scheduler,
  type SchedulerOptions,
  createScheduler,
  type LearningObject,
  type SrsState,
  type UnitState,
  type WeakItem,
  type WorkspaceStats,
} from "@mnemo/core";

/** Prompt side of a unit, shortened: what the learner saw when they failed. */
export function itemPreview(obj: LearningObject, itemId: string, direction: Direction): string {
  let text = "";
  if (obj.type === "deck") {
    const c = obj.cards.find((x) => x.id === itemId);
    if (c) text = direction === "rev" ? c.back : c.front;
  } else if (obj.type === "vocab") {
    const e = obj.entries.find((x) => x.id === itemId);
    if (e) text = direction === "rev" ? e.translation : e.term;
  }
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 80 ? `${flat.slice(0, 79)}…` : flat;
}
import type { EventBus } from "./events.js";
import type { Db } from "./storage/db.js";
import type { Store } from "./storage/store.js";

/** Local calendar day, YYYY-MM-DD. Stats and streaks follow the user's clock, not UTC. */
export function localDay(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, "0");
  const d = String(date.getDate()).padStart(2, "0");
  return `${y}-${m}-${d}`;
}

/** Local midnight of a YYYY-MM-DD day. */
function dayDate(day: string): Date {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/** Local midnight `daysAgo` calendar days before `now`'s local day. */
export function localDayStart(now: Date, daysAgo: number): Date {
  return new Date(now.getFullYear(), now.getMonth(), now.getDate() - daysAgo);
}

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
}

/** How a study plan steers one workspace (null: no plan). */
export interface PlanHooks {
  retention(wsId: string): number | null;
  newBudget(wsId: string): { objectIds: ReadonlySet<string> | null; newToday: number } | null;
}

const unitKey = (objectId: string, itemId: string, direction: string) =>
  `${objectId}\u0000${itemId}\u0000${direction}`;

export interface ReviewInput {
  objectId: string;
  itemId: string;
  direction: Direction;
  grade: Grade;
  durationMs?: number | undefined;
}

interface StateRow {
  object_id: string;
  item_id: string;
  direction: Direction;
  due: string;
  phase: string;
  state: string;
}

export class ReviewService {
  readonly #db: Db;
  readonly #store: Store;
  readonly #bus: EventBus;
  readonly #scheduler: Scheduler;
  readonly #now: () => Date;

  constructor(opts: {
    db: Db;
    store: Store;
    bus: EventBus;
    scheduler: Scheduler;
    /** Base options, for schedulers with a study plan's retention. */
    schedulerOptions?: SchedulerOptions;
    now?: () => Date;
  }) {
    this.#db = opts.db;
    this.#store = opts.store;
    this.#bus = opts.bus;
    this.#scheduler = opts.scheduler;
    this.#schedulerOptions = opts.schedulerOptions ?? {};
    this.#now = opts.now ?? (() => new Date());
  }

  readonly #schedulerOptions: SchedulerOptions;
  #plans: PlanHooks | null = null;
  readonly #byRetention = new Map<number, Scheduler>();

  /** Study plans (study.ts) adjust retention and the new-card quota per workspace. */
  setPlanHooks(hooks: PlanHooks): void {
    this.#plans = hooks;
  }

  /** The workspace's scheduler: the default, or one with the plan's desired retention. */
  #schedulerFor(wsId: string): Scheduler {
    const r = this.#plans?.retention(wsId) ?? null;
    if (r === null) return this.#scheduler;
    let s = this.#byRetention.get(r);
    if (!s) {
      s = createScheduler({ ...this.#schedulerOptions, desiredRetention: r });
      this.#byRetention.set(r, s);
    }
    return s;
  }

  /** New units introduced today in a workspace. */
  introducedToday(wsId: string): number {
    return (
      (
        this.#db
          .prepare("SELECT new_items FROM daily_stats WHERE workspace_id = ? AND day = ?")
          .get(wsId, localDay(this.#now())) as { new_items: number } | undefined
      )?.new_items ?? 0
    );
  }

  /** Never-reviewed and due-now units of some objects (all reviewable with null). */
  planCounts(wsId: string, objectIds: ReadonlySet<string> | null) {
    const nowIso = this.#now().toISOString();
    let newRemaining = 0;
    let dueToday = 0;
    for (const u of this.#liveUnits(wsId)) {
      if (objectIds && !objectIds.has(u.objectId)) continue;
      if (!u.row) newRemaining++;
      else if (u.row.due <= nowIso) dueToday++;
    }
    return { newRemaining, dueToday };
  }

  /** Average seconds per review over the last 30 days, or null without timed reviews. */
  secondsPerReview(wsId: string): number | null {
    const from = localDay(addDays(this.#now(), -30));
    const r = this.#db
      .prepare(
        "SELECT SUM(time_ms) AS ms, SUM(reviews) AS n FROM daily_stats WHERE workspace_id = ? AND day >= ? AND time_ms > 0",
      )
      .get(wsId, from) as { ms: number | null; n: number | null };
    if (!r.ms || !r.n) return null;
    return Math.min(60, Math.max(3, r.ms / r.n / 1000));
  }

  #state(wsId: string, objectId: string, itemId: string, direction: Direction): SrsState | null {
    const row = this.#db
      .prepare(
        "SELECT state FROM review_state WHERE workspace_id = ? AND object_id = ? AND item_id = ? AND direction = ?",
      )
      .get(wsId, objectId, itemId, direction) as { state: string } | undefined;
    if (!row) return null;
    const parsed = SrsStateSchema.safeParse(JSON.parse(row.state));
    return parsed.success ? parsed.data : null;
  }

  /**
   * Stores imported scheduling (Anki) for units of one object. No review log or daily stats
   * are written: those would invent review history that never happened in Mnemo.
   */
  importStates(
    wsId: string,
    objectId: string,
    states: readonly { itemId: string; direction: Direction; state: SrsState }[],
  ): number {
    const obj = this.#store.getObject(wsId, objectId);
    const units = new Set(reviewUnits(obj).map((u) => `${u.itemId}:${u.direction}`));
    const at = this.#now().toISOString();
    const insert = this.#db.prepare(
      `INSERT INTO review_state (workspace_id, object_id, item_id, direction, due, phase, state, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(workspace_id, object_id, item_id, direction) DO UPDATE SET
         due = excluded.due, phase = excluded.phase, state = excluded.state, updated_at = excluded.updated_at`,
    );
    let n = 0;
    this.#db.transaction(() => {
      for (const s of states) {
        if (!units.has(`${s.itemId}:${s.direction}`)) continue;
        const state = SrsStateSchema.parse(s.state);
        insert.run(
          wsId,
          obj.id,
          s.itemId,
          s.direction,
          state.due,
          state.phase,
          JSON.stringify(state),
          at,
        );
        n++;
      }
    })();
    return n;
  }

  /** Grades one unit, stores the new FSRS state and appends to the review log. */
  record(wsId: string, input: ReviewInput): ReviewResult {
    const obj = this.#store.getObject(wsId, input.objectId);
    if (!isReviewable(obj.type))
      throw new ValidationError(`objectId: a ${obj.type} has no reviewable items`);
    const unit = reviewUnits(obj).find(
      (u) => u.itemId === input.itemId && u.direction === input.direction,
    );
    if (!unit) {
      const exists = reviewUnits(obj).some((u) => u.itemId === input.itemId);
      if (exists)
        throw new ValidationError(
          `direction: item "${input.itemId}" has no "${input.direction}" side`,
        );
      throw new NotFoundError(`itemId: item "${input.itemId}" not found`);
    }
    const now = this.#now();
    const scheduler = this.#schedulerFor(wsId);
    const prev = this.#state(wsId, obj.id, unit.itemId, unit.direction) ?? scheduler.initial(now);
    const outcome = scheduler.grade(prev, input.grade, now);
    const day = localDay(now);
    const g = input.grade;
    this.#db.transaction(() => {
      this.#db
        .prepare(
          `INSERT INTO review_state (workspace_id, object_id, item_id, direction, due, phase, state, updated_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)
           ON CONFLICT(workspace_id, object_id, item_id, direction) DO UPDATE SET
             due = excluded.due, phase = excluded.phase, state = excluded.state, updated_at = excluded.updated_at`,
        )
        .run(
          wsId,
          obj.id,
          unit.itemId,
          unit.direction,
          outcome.state.due,
          outcome.state.phase,
          JSON.stringify(outcome.state),
          outcome.reviewedAt,
        );
      this.#db
        .prepare(
          `INSERT INTO review_log (workspace_id, object_id, item_id, direction, grade, reviewed_at, day, duration_ms, prev_state, next_state)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        )
        .run(
          wsId,
          obj.id,
          unit.itemId,
          unit.direction,
          g,
          outcome.reviewedAt,
          day,
          input.durationMs ?? null,
          JSON.stringify(prev),
          JSON.stringify(outcome.state),
        );
      this.#db
        .prepare(
          `INSERT INTO daily_stats (workspace_id, day, reviews, again, hard, good, easy, new_items, time_ms)
           VALUES (@ws, @day, 1, @again, @hard, @good, @easy, @isNew, @ms)
           ON CONFLICT(workspace_id, day) DO UPDATE SET
             reviews = reviews + 1, again = again + @again, hard = hard + @hard, good = good + @good,
             easy = easy + @easy, new_items = new_items + @isNew, time_ms = time_ms + @ms`,
        )
        .run({
          ws: wsId,
          day,
          again: g === "again" ? 1 : 0,
          hard: g === "hard" ? 1 : 0,
          good: g === "good" ? 1 : 0,
          easy: g === "easy" ? 1 : 0,
          isNew: prev.phase === "new" ? 1 : 0,
          ms: input.durationMs ?? 0,
        });
    })();
    this.#bus.emit({
      kind: "review.recorded",
      workspaceId: wsId,
      objectId: obj.id,
      itemId: unit.itemId,
      origin: "api",
    });
    return { state: outcome.state, preview: scheduler.preview(outcome.state, now) };
  }

  #states(wsId: string): StateRow[] {
    return this.#db
      .prepare(
        "SELECT object_id, item_id, direction, due, phase, state FROM review_state WHERE workspace_id = ?",
      )
      .all(wsId) as StateRow[];
  }

  /** Units of objects and items that still exist, with their stored state if any. */
  #liveUnits(wsId: string, objectId?: string) {
    const states = new Map(
      this.#states(wsId).map((r) => [unitKey(r.object_id, r.item_id, r.direction), r]),
    );
    const objects = this.#store
      .objects(wsId)
      .filter((o) => isReviewable(o.type) && (!objectId || o.id === objectId));
    return objects.flatMap((o) =>
      reviewUnits(o).map((u) => ({
        objectId: o.id,
        ...u,
        row: states.get(unitKey(o.id, u.itemId, u.direction)),
      })),
    );
  }

  /** Stored schedule of every reviewed unit of one object, for due labels. */
  unitStates(wsId: string, objectId: string): UnitState[] {
    this.#store.getObject(wsId, objectId);
    return this.#liveUnits(wsId, objectId).flatMap((u) =>
      u.row
        ? [
            {
              itemId: u.itemId,
              direction: u.direction,
              due: u.row.due,
              phase: u.row.phase as UnitState["phase"],
            },
          ]
        : [],
    );
  }

  /** Full FSRS state of every scheduled unit of an object (for export). */
  fullStates(
    wsId: string,
    objectId: string,
  ): { itemId: string; direction: Direction; state: SrsState }[] {
    return this.unitStates(wsId, objectId).flatMap((u) => {
      const state = this.#state(wsId, objectId, u.itemId, u.direction);
      return state ? [{ itemId: u.itemId, direction: u.direction, state }] : [];
    });
  }

  /** Due reviews first (oldest due first), then new units up to today's remaining new-item budget. */
  due(
    wsId: string,
    opts: { limit: number; newLimit: number; objectId?: string | undefined },
  ): DueQueue {
    this.#store.getWorkspace(wsId);
    if (opts.objectId) this.#store.getObject(wsId, opts.objectId);
    const now = this.#now();
    const nowIso = now.toISOString();
    const units = this.#liveUnits(wsId, opts.objectId);
    const due: DueItem[] = units
      .flatMap((u) => (u.row && u.row.due <= nowIso ? [{ ...u, due: u.row.due }] : []))
      .sort((a, b) => a.due.localeCompare(b.due))
      .map((u) => ({
        objectId: u.objectId,
        itemId: u.itemId,
        direction: u.direction,
        isNew: false,
        due: u.due,
      }));
    const introducedToday = this.introducedToday(wsId);
    let newBudget = Math.max(0, opts.newLimit - introducedToday);
    let freshUnits = units.filter((u) => !u.row);
    // A study plan sets today's new-card quota and puts its objects first.
    const planned = this.#plans?.newBudget(wsId) ?? null;
    if (planned) {
      newBudget = Math.max(newBudget, planned.newToday);
      const inPlan = planned.objectIds;
      if (inPlan)
        freshUnits = [
          ...freshUnits.filter((u) => inPlan.has(u.objectId)),
          ...freshUnits.filter((u) => !inPlan.has(u.objectId)),
        ];
    }
    const fresh: DueItem[] = freshUnits.slice(0, newBudget).map((u) => ({
      objectId: u.objectId,
      itemId: u.itemId,
      direction: u.direction,
      isNew: true,
      due: nowIso,
    }));
    const items = [...due, ...fresh].slice(0, opts.limit);
    return { items, dueCount: due.length, newCount: fresh.length };
  }

  stats(wsId: string, days: number): WorkspaceStats {
    this.#store.getWorkspace(wsId);
    const now = this.#now();
    const from = localDay(addDays(now, -(days - 1)));
    const rows = this.#db
      .prepare(
        `SELECT day, reviews, again, hard, good, easy, new_items AS newItems, time_ms AS timeMs
         FROM daily_stats WHERE workspace_id = ? AND day >= ? ORDER BY day`,
      )
      .all(wsId, from) as DailyStat[];
    const byDay = new Map(rows.map((r) => [r.day, r]));
    const daily: DailyStat[] = [];
    for (let i = days - 1; i >= 0; i--) {
      const day = localDay(addDays(now, -i));
      daily.push(
        byDay.get(day) ?? {
          day,
          reviews: 0,
          again: 0,
          hard: 0,
          good: 0,
          easy: 0,
          newItems: 0,
          timeMs: 0,
        },
      );
    }
    const units = this.#liveUnits(wsId);
    const nowIso = now.toISOString();
    const reviews = (
      this.#db.prepare("SELECT COUNT(*) AS n FROM review_log WHERE workspace_id = ?").get(wsId) as {
        n: number;
      }
    ).n;
    return {
      daily,
      totals: {
        items: units.length,
        learned: units.filter((u) => u.row && u.row.phase !== "new").length,
        due: units.filter((u) => u.row && u.row.due <= nowIso).length,
        reviews,
      },
      streak: this.#streak(wsId, now),
    };
  }

  /**
   * Units the learner struggles with, worst first. Score = lapses + recent "again" grades +
   * forgetting (1 - recall). Only units reviewed at least once count.
   */
  weak(wsId: string, limit: number): WeakItem[] {
    this.#store.getWorkspace(wsId);
    const now = this.#now();
    const since = addDays(now, -30).toISOString();
    const fails = new Map(
      (
        this.#db
          .prepare(
            `SELECT object_id, item_id, direction, COUNT(*) AS n FROM review_log
             WHERE workspace_id = ? AND grade = 'again' AND reviewed_at >= ?
             GROUP BY object_id, item_id, direction`,
          )
          .all(wsId, since) as {
          object_id: string;
          item_id: string;
          direction: string;
          n: number;
        }[]
      ).map((r) => [unitKey(r.object_id, r.item_id, r.direction), r.n]),
    );
    const objects = new Map(this.#store.objects(wsId).map((o) => [o.id, o]));
    const scored = this.#liveUnits(wsId).flatMap((u) => {
      if (!u.row) return [];
      const parsed = SrsStateSchema.safeParse(JSON.parse(u.row.state));
      if (!parsed.success || parsed.data.phase === "new") return [];
      const state = parsed.data;
      const recall = this.#scheduler.retrievability(state, now);
      const recentFails = fails.get(unitKey(u.objectId, u.itemId, u.direction)) ?? 0;
      const score = state.lapses + recentFails + (1 - recall) * 2;
      if (score < 0.5) return [];
      const obj = objects.get(u.objectId);
      const text = obj ? itemPreview(obj, u.itemId, u.direction) : "";
      const item: WeakItem = {
        objectId: u.objectId,
        itemId: u.itemId,
        direction: u.direction,
        text,
        lapses: state.lapses,
        recall: Math.round(recall * 100) / 100,
        recentFails,
      };
      return [{ item, score }];
    });
    return scored
      .sort((a, b) => b.score - a.score)
      .slice(0, limit)
      .map((s) => s.item);
  }

  /** Due units of every workspace: reviews (oldest due first), then new units. */
  globalDue(opts: { limit: number; newLimit: number }): GlobalDueQueue {
    const per = this.#store.listWorkspaces().map((ws) => ({
      ws,
      q: this.due(ws.id, { limit: 1000, newLimit: opts.newLimit }),
    }));
    const tag = (wsId: string, items: DueItem[]): QueueItem[] =>
      items.map((i) => ({ ...i, workspaceId: wsId }));
    const due = per
      .flatMap(({ ws, q }) =>
        tag(
          ws.id,
          q.items.filter((i) => !i.isNew),
        ),
      )
      .sort((a, b) => a.due.localeCompare(b.due));
    const fresh = per.flatMap(({ ws, q }) =>
      tag(
        ws.id,
        q.items.filter((i) => i.isNew),
      ),
    );
    return {
      items: [...due, ...fresh].slice(0, opts.limit),
      dueCount: due.length,
      newCount: fresh.length,
    };
  }

  /** Everything the stats page shows, across all workspaces. */
  overview(opts: { newLimit: number }): StatsOverview {
    const now = this.#now();
    const today = localDay(now);
    const from = localDay(addDays(now, -(HEATMAP_DAYS - 1)));
    const perDay = new Map(
      (
        this.#db
          .prepare("SELECT day, SUM(reviews) AS n FROM daily_stats WHERE day >= ? GROUP BY day")
          .all(from) as { day: string; n: number }[]
      ).map((r) => [r.day, r.n]),
    );
    const heatmap = Array.from({ length: HEATMAP_DAYS }, (_, i) => {
      const day = localDay(addDays(now, i - (HEATMAP_DAYS - 1)));
      return { day, reviews: perDay.get(day) ?? 0 };
    });

    const since = addDays(now, -30).toISOString();
    const ret = this.#db
      .prepare(
        `SELECT COUNT(*) AS n, SUM(CASE WHEN grade = 'again' THEN 1 ELSE 0 END) AS failed
         FROM review_log WHERE reviewed_at >= ? AND json_extract(prev_state, '$.phase') = 'review'`,
      )
      .get(since) as { n: number; failed: number | null };
    const retention = ret.n > 0 ? (ret.n - (ret.failed ?? 0)) / ret.n : null;

    const reviewedToday = new Map(
      (
        this.#db
          .prepare("SELECT workspace_id, reviews FROM daily_stats WHERE day = ?")
          .all(today) as { workspace_id: string; reviews: number }[]
      ).map((r) => [r.workspace_id, r.reviews]),
    );

    // Forecast buckets: day 0 = today incl. overdue, then by local due day.
    const dayIndex = new Map(
      Array.from({ length: FORECAST_DAYS }, (_, i) => [localDay(addDays(now, i)), i]),
    );
    const forecastCounts: number[] = Array.from({ length: FORECAST_DAYS }, () => 0);
    const nowIso = now.toISOString();

    const workspaces: WorkspaceDueSummary[] = this.#store.listWorkspaces().map((ws) => {
      const q = this.due(ws.id, { limit: 1, newLimit: opts.newLimit });
      for (const u of this.#liveUnits(ws.id)) {
        if (!u.row) continue;
        const idx = u.row.due <= nowIso ? 0 : dayIndex.get(localDay(new Date(u.row.due)));
        if (idx !== undefined) forecastCounts[idx] = (forecastCounts[idx] ?? 0) + 1;
      }
      return {
        id: ws.id,
        name: ws.name,
        color: ws.color,
        due: q.dueCount,
        newCount: q.newCount,
        reviewedToday: reviewedToday.get(ws.id) ?? 0,
      };
    });

    const { current, best } = this.#streaks(null, now);
    return {
      streak: current,
      bestStreak: best,
      today: {
        due: workspaces.reduce((n, w) => n + w.due, 0),
        newCount: workspaces.reduce((n, w) => n + w.newCount, 0),
        reviewed: [...reviewedToday.values()].reduce((n, v) => n + v, 0),
      },
      retention,
      heatmap,
      forecast: [...dayIndex.keys()].map((day, i) => ({ day, due: forecastCounts[i] ?? 0 })),
      workspaces,
    };
  }

  /** Current and best streak over the days with reviews (one workspace, or all with null). */
  #streaks(wsId: string | null, now: Date): { current: number; best: number } {
    const rows = (
      wsId
        ? this.#db
            .prepare(
              "SELECT DISTINCT day FROM daily_stats WHERE workspace_id = ? AND reviews > 0 ORDER BY day",
            )
            .all(wsId)
        : this.#db
            .prepare("SELECT DISTINCT day FROM daily_stats WHERE reviews > 0 ORDER BY day")
            .all()
    ) as { day: string }[];
    const days = new Set(rows.map((r) => r.day));
    let best = 0;
    let run = 0;
    let prev: string | null = null;
    for (const { day } of rows) {
      run = prev !== null && localDay(addDays(dayDate(prev), 1)) === day ? run + 1 : 1;
      best = Math.max(best, run);
      prev = day;
    }
    // Today not reviewed yet doesn't break the streak; it starts counting from yesterday.
    let cursor = days.has(localDay(now)) ? now : addDays(now, -1);
    let current = 0;
    while (days.has(localDay(cursor))) {
      current++;
      cursor = addDays(cursor, -1);
    }
    return { current, best };
  }

  #streak(wsId: string, now: Date): number {
    return this.#streaks(wsId, now).current;
  }
}
