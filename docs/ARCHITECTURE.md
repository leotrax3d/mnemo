# Architecture

## Packages

| Package         | Role                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| `@mnemo/core`   | Zod schemas + types for all learning objects, item patch ops, FSRS wrapper, REST contract, stable JSON     |
| `@mnemo/server` | Fastify REST + WebSocket, file storage, SQLite index, file watcher, CLIs (`rebuild-index`, `seed:demo`)    |

`@mnemo/core/fixtures` exports one valid example object per type (tests, demo seed).

## Storage

```
<dataRoot>/                      MNEMO_DATA_DIR, default ~/Mnemo
  mnemo.db                       SQLite, WAL
  .trash/<slug>-<timestamp>/     deleted workspaces (moved, never rm -rf)
  workspaces/<slug>/
    workspace.json               { id, name, color, createdAt }
    objects/<id>.json            one object per file, pretty JSON, stable key order
```

- **Files are the source of truth.** The `Store` keeps parsed objects in memory and mirrors metadata
  (`workspaces`, `objects`) and search text (`objects_fts`, FTS5) into SQLite. On every start the
  file-derived tables are rebuilt from disk; `pnpm rebuild-index` does the same offline.
- **DB-only tables:** `review_state` (FSRS state per unit), `review_log`, `daily_stats`,
  `sessions`. Rebuilding never touches them.
- **Writes** are synchronous and atomic: temp file in the same folder, fsync, rename (with retries
  for transient Windows locks). Keys are ordered `id, type, kind, title…` then alphabetically, so
  files diff cleanly under Git/Syncthing.
- **External edits:** chokidar watches `workspaces/` (depth 2, `awaitWriteFinish`). Each event is
  reconciled per path: content identical to memory (our own write) is ignored; otherwise the
  object is re-validated, re-indexed and a change event with `origin: "external"` is emitted.
  Invalid external edits emit `object.invalid` and keep the last good version in memory.
- **Path safety:** object and workspace IDs must match `^[A-Za-z0-9_-]{1,40}$`; every path is
  built with `safeJoin`, which rejects anything resolving outside its root.

## Review units

Deck cards and vocab entries are FSRS items. A unit is `(objectId, itemId, direction)`:
`basic`/`cloze` cards have `fwd`, `reverse` cards and vocab entries have `fwd` and `rev`. States of
removed items stay in the DB (history) but are filtered out of queues and stats. The due queue
returns due units (oldest first), then new units up to the daily new-item budget (`newLimit`
minus units first reviewed today). Days are local calendar days.

FSRS: `ts-fsrs` 5.x (`fsrs()` + `next()`), wrapped by `createScheduler()` in core. v6 requires
Node ≥ 24, so it stays pinned to 5.x while Node 22 LTS is supported.

## REST API

All routes are under `/api`. Bodies and queries are validated with the Zod schemas in
`packages/core/src/api.ts`. Errors are `{ "error": "<path>: <problem>" }`, one line, with 400
(invalid), 404 (unknown), 409 (duplicate id), 403 (host/origin guard).

| Method | Path                                         | Body / query                                    |
| ------ | -------------------------------------------- | ----------------------------------------------- |
| GET    | `/health`                                    |                                                 |
| GET    | `/workspaces`                                |                                                 |
| POST   | `/workspaces`                                | `{ name, color? }` → 201                        |
| GET    | `/workspaces/:wsId`                          |                                                 |
| PATCH  | `/workspaces/:wsId`                          | `{ name?, color? }`                             |
| DELETE | `/workspaces/:wsId`                          | moves the folder to `.trash/`                   |
| GET    | `/workspaces/:wsId/objects`                  | `?type=` → `ObjectSummary[]`                    |
| POST   | `/workspaces/:wsId/objects`                  | object without id/timestamps; item ids optional |
| GET    | `/workspaces/:wsId/objects/:id`              |                                                 |
| PUT    | `/workspaces/:wsId/objects/:id`              | full replacement, same `type`                   |
| PATCH  | `/workspaces/:wsId/objects/:id`              | `{ title?, tags?, sourceRefs? }`                |
| DELETE | `/workspaces/:wsId/objects/:id`              |                                                 |
| POST   | `/workspaces/:wsId/objects/:id/items`        | `{ items[], position? }` → `{ ok, id, count, ids }` |
| PATCH  | `/workspaces/:wsId/objects/:id/items`        | `{ items: [{ id, ...fields }] }`                |
| POST   | `/workspaces/:wsId/objects/:id/items/remove` | `{ ids[] }`                                     |
| GET    | `/workspaces/:wsId/due`                      | `?limit=100&newLimit=20&objectId=`              |
| POST   | `/workspaces/:wsId/reviews`                  | `{ objectId, itemId, direction?, grade, durationMs? }` |
| GET    | `/workspaces/:wsId/stats`                    | `?days=30` → daily rows, totals, streak         |
| GET    | `/workspaces/:wsId/search`                   | `?q=&limit=`                                    |
| GET    | `/search`                                    | `?q=&limit=` across workspaces                  |
| WS     | `/events`                                    | server → client `ChangeEvent` JSON              |

Mind-map items are nodes: add with `{ parentId, label, note?, children? }`, update `{ id, label?, note? }`,
remove deletes the subtree (never the root).

## Security

The server binds to `127.0.0.1`. While bound to loopback it rejects requests whose `Host` isn't a
loopback name (DNS rebinding) and any `Origin` that isn't loopback, including `null` (other web
pages driving the API or WebSocket). LAN access with auth comes in Phase 7.
