import { ConflictError, type PluginAttemptOutcome } from "@mnemo/core";
import { z } from "zod";
import { parse } from "./http.js";
import type { Db } from "./storage/db.js";

const outcome = z
  .strictObject({
    items: z
      .array(
        z.strictObject({
          id: z.string().regex(/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,79}$/),
          correct: z.boolean(),
        }),
      )
      .min(1)
      .max(128),
  })
  .refine(({ items }) => new Set(items.map(({ id }) => id)).size === items.length, {
    path: ["items"],
    message: "Attempt item IDs must be unique",
  });

export function parseAttempt(raw: unknown): PluginAttemptOutcome {
  return parse(outcome, raw);
}

interface AttemptRow {
  plugin: string;
  objectId: string;
  requestId: string;
  createdAt: string;
  correct: number;
  total: number;
  outcomes: string;
}

export class PluginAttempts {
  constructor(private readonly db: Db) {}

  record(
    workspace: string,
    plugin: string,
    object: string,
    request: string,
    now: Date,
    result: PluginAttemptOutcome,
  ): void {
    const items = [...result.items].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
    const outcomes = JSON.stringify(items);
    const added = this.db
      .prepare(
        `
      INSERT INTO plugin_attempts
      (workspace_id, plugin, object_id, request_id, created_at, correct, total, outcomes)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(workspace_id, plugin, object_id, request_id) DO NOTHING
    `,
      )
      .run(
        workspace,
        plugin,
        object,
        request,
        now.toISOString(),
        items.filter((item) => item.correct).length,
        items.length,
        outcomes,
      );
    if (!added.changes) {
      const saved = this.db
        .prepare(
          `
        SELECT outcomes FROM plugin_attempts
        WHERE workspace_id = ? AND plugin = ? AND object_id = ? AND request_id = ?
      `,
        )
        .pluck()
        .get(workspace, plugin, object, request);
      if (saved !== outcomes)
        throw new ConflictError("This plugin attempt request has already been used");
    }
  }

  list(workspace: string, limit: number) {
    const rows = this.db
      .prepare(
        `
      SELECT plugin, object_id AS objectId, request_id AS requestId, created_at AS createdAt, correct, total, outcomes
      FROM plugin_attempts WHERE workspace_id = ?
      ORDER BY created_at DESC, rowid DESC LIMIT ?
    `,
      )
      .all(workspace, limit) as AttemptRow[];
    return rows.map(({ outcomes, ...entry }) => ({
      ...entry,
      items: JSON.parse(outcomes) as PluginAttemptOutcome["items"],
    }));
  }
}
