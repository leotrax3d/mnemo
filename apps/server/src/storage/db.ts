import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";

export type Db = Database.Database;

/**
 * Ordered migrations. Never edit a shipped one; append a new entry instead.
 * `objects`, `objects_fts` and `workspaces` are a cache of the files and can be rebuilt.
 * `review_state`, `review_log`, `daily_stats` and `sessions` exist only here.
 */
const MIGRATIONS: string[] = [
  `
  CREATE TABLE workspaces (
    id TEXT PRIMARY KEY,
    slug TEXT NOT NULL UNIQUE,
    name TEXT NOT NULL,
    color TEXT NOT NULL,
    created_at TEXT NOT NULL
  );
  CREATE TABLE objects (
    workspace_id TEXT NOT NULL,
    id TEXT NOT NULL,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    tags TEXT NOT NULL,
    item_count INTEGER NOT NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, id)
  );
  CREATE VIRTUAL TABLE objects_fts USING fts5(
    title, body, workspace_id UNINDEXED, object_id UNINDEXED,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  CREATE TABLE review_state (
    workspace_id TEXT NOT NULL,
    object_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    due TEXT NOT NULL,
    phase TEXT NOT NULL,
    state TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY (workspace_id, object_id, item_id, direction)
  );
  CREATE INDEX review_state_due ON review_state (workspace_id, due);
  CREATE TABLE review_log (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    workspace_id TEXT NOT NULL,
    object_id TEXT NOT NULL,
    item_id TEXT NOT NULL,
    direction TEXT NOT NULL,
    grade TEXT NOT NULL,
    reviewed_at TEXT NOT NULL,
    day TEXT NOT NULL,
    duration_ms INTEGER,
    prev_state TEXT NOT NULL,
    next_state TEXT NOT NULL
  );
  CREATE INDEX review_log_item ON review_log (workspace_id, object_id, item_id);
  CREATE INDEX review_log_day ON review_log (workspace_id, day);
  CREATE TABLE daily_stats (
    workspace_id TEXT NOT NULL,
    day TEXT NOT NULL,
    reviews INTEGER NOT NULL DEFAULT 0,
    again INTEGER NOT NULL DEFAULT 0,
    hard INTEGER NOT NULL DEFAULT 0,
    good INTEGER NOT NULL DEFAULT 0,
    easy INTEGER NOT NULL DEFAULT 0,
    new_items INTEGER NOT NULL DEFAULT 0,
    time_ms INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, day)
  );
  CREATE TABLE sessions (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    provider TEXT NOT NULL,
    title TEXT NOT NULL DEFAULT '',
    resume_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
  CREATE INDEX sessions_ws ON sessions (workspace_id, updated_at);
  `,
  // 2: chat sessions remember their model (Phase 3).
  `ALTER TABLE sessions ADD COLUMN model TEXT;`,
  // 3: logged-in remote devices (Phase 7). Only a SHA-256 of each session token is stored.
  `
  CREATE TABLE auth_sessions (
    id TEXT PRIMARY KEY,
    token_hash TEXT NOT NULL UNIQUE,
    csrf TEXT NOT NULL,
    label TEXT NOT NULL,
    created_at TEXT NOT NULL,
    last_seen TEXT NOT NULL,
    expires_at TEXT NOT NULL
  );
  `,
  // 4: exam simulation results (Phase 9). Exams themselves aren't stored, only outcomes.
  `
  CREATE TABLE exam_results (
    id TEXT PRIMARY KEY,
    workspace_id TEXT NOT NULL,
    taken_at TEXT NOT NULL,
    duration_min INTEGER NOT NULL,
    used_sec INTEGER NOT NULL,
    score REAL NOT NULL,
    max_score INTEGER NOT NULL,
    percent REAL NOT NULL,
    scale TEXT NOT NULL,
    grade TEXT NOT NULL,
    weak_topics TEXT NOT NULL
  );
  CREATE INDEX exam_results_ws ON exam_results (workspace_id, taken_at);
  `,
  // 5: confusion pairs (Phase 10): wrong answers that matched another item's answer.
  `
  CREATE TABLE confusions (
    workspace_id TEXT NOT NULL,
    a_key TEXT NOT NULL,
    b_key TEXT NOT NULL,
    count INTEGER NOT NULL DEFAULT 0,
    last_at TEXT NOT NULL,
    dismissed INTEGER NOT NULL DEFAULT 0,
    PRIMARY KEY (workspace_id, a_key, b_key)
  );
  `,
  // 6: command palette search (Phase 12): items and source chunks. Rebuilt from files on start.
  `
  CREATE VIRTUAL TABLE items_fts USING fts5(
    text, workspace_id UNINDEXED, object_id UNINDEXED, item_id UNINDEXED,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  CREATE VIRTUAL TABLE sources_fts USING fts5(
    title, text, workspace_id UNINDEXED, source_id UNINDEXED, chunk UNINDEXED,
    tokenize = 'unicode61 remove_diacritics 2'
  );
  `,
  // 7: plugin-owned objects, permission decisions and FSRS state.
  `
  CREATE TABLE plugin_permissions (
    name TEXT NOT NULL, fingerprint TEXT NOT NULL, allowed INTEGER NOT NULL,
    PRIMARY KEY (name, fingerprint)
  );
  CREATE TABLE plugin_objects (
    workspace_id TEXT NOT NULL, plugin TEXT NOT NULL, id TEXT NOT NULL,
    title TEXT NOT NULL, data TEXT NOT NULL,
    PRIMARY KEY (workspace_id, plugin, id)
  );
  CREATE TABLE plugin_reviews (
    workspace_id TEXT NOT NULL, plugin TEXT NOT NULL, object_id TEXT NOT NULL,
    item_id TEXT NOT NULL, state TEXT NOT NULL,
    PRIMARY KEY (workspace_id, plugin, object_id, item_id)
  );
  `,
  // 8: graded plugin attempts, deduplicated by the originating action.
  `
  CREATE TABLE plugin_attempts (
    workspace_id TEXT NOT NULL, plugin TEXT NOT NULL, object_id TEXT NOT NULL,
    request_id TEXT NOT NULL, created_at TEXT NOT NULL, correct INTEGER NOT NULL,
    total INTEGER NOT NULL, outcomes TEXT NOT NULL,
    PRIMARY KEY (workspace_id, plugin, object_id, request_id)
  );
  CREATE INDEX plugin_attempts_ws_date ON plugin_attempts(workspace_id, created_at DESC);
  `,
  // 9: pending removals from trusted agent turns, pinned to the exact object file revision.
  `
  CREATE TABLE item_removal_proposals (
    id TEXT PRIMARY KEY,
    subject_id TEXT NOT NULL,
    object_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    base_revision TEXT NOT NULL,
    requested_ids TEXT NOT NULL,
    item_count INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'rejected'))
  );
  CREATE INDEX item_removal_proposals_object
    ON item_removal_proposals (subject_id, object_id, created_at DESC);
  `,
  // 10: the review queue also holds item updates. Payload keeps the exact patches and diff.
  `
  ALTER TABLE item_removal_proposals ADD COLUMN kind TEXT NOT NULL DEFAULT 'remove-items'
    CHECK (kind IN ('remove-items', 'update-items'));
  ALTER TABLE item_removal_proposals ADD COLUMN payload TEXT;
  `,
  // 11: mind-map node edits and large additions join the queue; decisions are told to the
  // agent once (decided_at, delivered). SQLite can't widen a CHECK, so the table is rebuilt.
  `
  CREATE TABLE item_proposals_v11 (
    id TEXT PRIMARY KEY,
    subject_id TEXT NOT NULL,
    object_id TEXT NOT NULL,
    turn_id TEXT NOT NULL,
    base_revision TEXT NOT NULL,
    requested_ids TEXT NOT NULL,
    item_count INTEGER NOT NULL,
    created_at INTEGER NOT NULL,
    state TEXT NOT NULL DEFAULT 'pending' CHECK (state IN ('pending', 'accepted', 'rejected')),
    kind TEXT NOT NULL DEFAULT 'remove-items'
      CHECK (kind IN ('remove-items', 'update-items', 'add-items', 'mindmap-node')),
    payload TEXT,
    decided_at INTEGER,
    accepted_ids TEXT,
    delivered INTEGER NOT NULL DEFAULT 0
  );
  INSERT INTO item_proposals_v11 (id, subject_id, object_id, turn_id, base_revision,
    requested_ids, item_count, created_at, state, kind, payload, delivered)
    SELECT id, subject_id, object_id, turn_id, base_revision, requested_ids, item_count,
    created_at, state, kind, payload, 1 FROM item_removal_proposals;
  DROP TABLE item_removal_proposals;
  ALTER TABLE item_proposals_v11 RENAME TO item_removal_proposals;
  CREATE INDEX item_removal_proposals_object
    ON item_removal_proposals (subject_id, object_id, created_at DESC);
  `,
];

export const SCHEMA_VERSION = MIGRATIONS.length;

function versionOf(db: Db): number {
  const current = db.pragma("user_version", { simple: true }) as number;
  if (current > SCHEMA_VERSION) {
    throw new Error(
      `mnemo.db is version ${current}, this build knows ${SCHEMA_VERSION}. Update Mnemo.`,
    );
  }
  return current;
}

/** Inspect the version without opening a writable DB before the pre-migration snapshot. */
export function readDatabaseVersion(file: string): number | null {
  if (!fs.existsSync(file)) return null;
  const db = new Database(file, { readonly: true, fileMustExist: true, timeout: 5000 });
  try {
    return versionOf(db);
  } finally {
    db.close();
  }
}

export function openDb(file: string, backedUpVersion?: number): Db {
  const persistent = file !== ":memory:";
  const existed = persistent && fs.existsSync(file);
  if (persistent) fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new Database(file);
  try {
    const current = versionOf(db);
    if (existed && current < SCHEMA_VERSION && current !== backedUpVersion) {
      throw new Error("Back up mnemo.db before migrating its schema");
    }
    db.pragma("journal_mode = WAL");
    db.pragma("synchronous = NORMAL");
    db.pragma("foreign_keys = ON");
    db.pragma("busy_timeout = 5000");
    db.transaction(() => {
      const start = versionOf(db);
      if (existed && start < SCHEMA_VERSION && start !== backedUpVersion) {
        throw new Error("mnemo.db changed before migration. Restart Mnemo.");
      }
      for (const sql of MIGRATIONS.slice(start)) db.exec(sql);
      if (start !== SCHEMA_VERSION) db.pragma(`user_version = ${SCHEMA_VERSION}`);
    }).immediate();
    return db;
  } catch (error) {
    db.close();
    throw error;
  }
}
