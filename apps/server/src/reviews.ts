import {
  NotFoundError,
  SrsStateSchema,
  ValidationError,
  isReviewable,
  reviewUnits,
  type DailyStat,
  type Direction,
  type DueItem,
  type DueQueue,
  type Grade,
  type ReviewResult,
  type Scheduler,
  type SrsState,
  type WorkspaceStats,
} from "@mnemo/core";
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

function addDays(date: Date, days: number): Date {
  const d = new Date(date);
  d.setDate(d.getDate() + days);
  return d;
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
    now?: () => Date;
  }) {
    this.#db = opts.db;
    this.#store = opts.store;
    this.#bus = opts.bus;
    this.#scheduler = opts.scheduler;
    this.#now = opts.now ?? (() => new Date());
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
    const prev =
      this.#state(wsId, obj.id, unit.itemId, unit.direction) ?? this.#scheduler.initial(now);
    const outcome = this.#scheduler.grade(prev, input.grade, now);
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
    return { state: outcome.state, preview: this.#scheduler.preview(outcome.state, now) };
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
    const introducedToday =
      (
        this.#db
          .prepare("SELECT new_items FROM daily_stats WHERE workspace_id = ? AND day = ?")
          .get(wsId, localDay(now)) as { new_items: number } | undefined
      )?.new_items ?? 0;
    const newBudget = Math.max(0, opts.newLimit - introducedToday);
    const fresh: DueItem[] = units
      .filter((u) => !u.row)
      .slice(0, newBudget)
      .map((u) => ({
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

  #streak(wsId: string, now: Date): number {
    const days = new Set(
      (
        this.#db
          .prepare(
            "SELECT day FROM daily_stats WHERE workspace_id = ? AND reviews > 0 ORDER BY day DESC LIMIT 400",
          )
          .all(wsId) as { day: string }[]
      ).map((r) => r.day),
    );
    // Today not reviewed yet doesn't break the streak; it starts counting from yesterday.
    let cursor = days.has(localDay(now)) ? now : addDays(now, -1);
    let streak = 0;
    while (days.has(localDay(cursor))) {
      streak++;
      cursor = addDays(cursor, -1);
    }
    return streak;
  }
}
