import type { Db } from "./db.js";

/** Index entry for a chat transcript in `chats/<id>.jsonl`. Filled by agent sessions (Phase 3). */
export interface SessionRecord {
  id: string;
  workspaceId: string;
  provider: string;
  title: string;
  resumeId: string | null;
  createdAt: string;
  updatedAt: string;
}

export class SessionIndex {
  readonly #db: Db;

  constructor(db: Db) {
    this.#db = db;
  }

  upsert(s: SessionRecord): void {
    this.#db
      .prepare(
        `INSERT INTO sessions (id, workspace_id, provider, title, resume_id, created_at, updated_at)
         VALUES (@id, @workspaceId, @provider, @title, @resumeId, @createdAt, @updatedAt)
         ON CONFLICT(id) DO UPDATE SET title = excluded.title, resume_id = excluded.resume_id,
           updated_at = excluded.updated_at`,
      )
      .run(s);
  }

  list(workspaceId: string, limit = 50): SessionRecord[] {
    return this.#db
      .prepare(
        `SELECT id, workspace_id AS workspaceId, provider, title, resume_id AS resumeId,
                created_at AS createdAt, updated_at AS updatedAt
         FROM sessions WHERE workspace_id = ? ORDER BY updated_at DESC LIMIT ?`,
      )
      .all(workspaceId, limit) as SessionRecord[];
  }

  get(id: string): SessionRecord | null {
    return (
      (this.#db
        .prepare(
          `SELECT id, workspace_id AS workspaceId, provider, title, resume_id AS resumeId,
                  created_at AS createdAt, updated_at AS updatedAt FROM sessions WHERE id = ?`,
        )
        .get(id) as SessionRecord | undefined) ?? null
    );
  }

  remove(id: string): void {
    this.#db.prepare("DELETE FROM sessions WHERE id = ?").run(id);
  }
}
