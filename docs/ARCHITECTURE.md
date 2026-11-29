# Architecture

## Packages

| Package         | Role                                                                                                       |
| --------------- | ---------------------------------------------------------------------------------------------------------- |
| `@mnemo/core`   | Zod schemas + types for all learning objects, item patch ops, FSRS wrapper, REST contract, stable JSON     |
| `@mnemo/server` | Fastify REST + WebSocket, file storage, SQLite index, file watcher, CLIs (`rebuild-index`, `seed:demo`)    |
| `@mnemo/mcp`    | `mnemo-mcp` stdio MCP server: tools, prompts, resources; talks to the running server over REST              |
| `@mnemo/providers` | `AgentProvider` adapters (claude-code, codex, ollama, anthropic-api, openai-api), Mnemo's own tool loop, system prompt |
| `@mnemo/skills` | Agent skills (source of truth) + generators for Claude Code, Codex and the Ollama/API prompt bundle         |
| `@mnemo/ingest` | Extraction (PDF incl. scans, images, web, YouTube, Word/HTML) and imports (Anki, Notion); pure functions over bytes |
| `@mnemo/export` | Anki `.apkg` writer and PDF export (pdfkit + vendored Geist); pure functions over objects |
| `bin/mnemo.mjs` | The `mnemo` command: server + built web app on one port, via tsx |
| `evals/`        | Agent evals against real providers (`pnpm evals`), Markdown reports in `evals/reports/`                     |

`@mnemo/core/fixtures` exports one valid example object per type (tests, demo seed).

## Storage

```
<dataRoot>/                      MNEMO_DATA_DIR, default ~/Mnemo
  mnemo.db                       SQLite, WAL
  .trash/<slug>-<timestamp>/     deleted workspaces (moved, never rm -rf)
  workspaces/<slug>/
    workspace.json               { id, name, color, createdAt }
    objects/<id>.json            one object per file, pretty JSON, stable key order
    sources/<id>/                source.json (meta), extracted.md, chunks.json, the original file
    .claude/skills/<name>/SKILL.md   generated Claude Code skills
    AGENTS.md                    generated Codex guidance
    chats/<sessionId>.jsonl      chat transcript (user + assistant entries)
  api.json                       { url, token, pid } of the running server (local tools read it)
  settings.json                  default provider, per-provider model/host/base URL/API key (0600)
  .runtime/sessions/<id>/        generated mcp.json + system prompt for a live agent session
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
| GET    | `/workspaces/:wsId/objects/:id/srs`          | stored schedule per reviewed unit (due labels)  |
| GET    | `/workspaces/:wsId/due`                      | `?limit=100&newLimit=20&objectId=`              |
| POST   | `/workspaces/:wsId/reviews`                  | `{ objectId, itemId, direction?, grade, durationMs? }` |
| GET    | `/workspaces/:wsId/stats`                    | `?days=30` → daily rows, totals, streak         |
| GET    | `/workspaces/:wsId/search`                   | `?q=&limit=`                                    |
| GET    | `/workspaces/:wsId/weak`                     | `?limit=10` → `WeakItem[]`, worst first         |
| GET    | `/workspaces/:wsId/sources`                  | → `SourceSummary[]`                             |
| POST   | `/workspaces/:wsId/sources`                  | `{ title, text, kind? }` Markdown import → 201  |
| GET    | `/workspaces/:wsId/sources/:id`              | table of contents; `?chunk=n` → chunk text      |
| POST   | `/workspaces/:wsId/ingest/upload`            | raw `application/octet-stream`, `?name=&sessionId=` → 202 job |
| POST   | `/workspaces/:wsId/ingest/url`               | `{ url, sessionId? }` → 202 job                 |
| POST   | `/workspaces/:wsId/ingest/text`              | `{ text, title?, sessionId? }` → 202 job        |
| GET    | `/workspaces/:wsId/ingest`                   | recent jobs, newest first                       |
| GET    | `/workspaces/:wsId/ingest/:id`               | one job                                         |
| POST   | `/workspaces/:wsId/ingest/:id/cancel`        | aborts a queued or running job                  |
| GET    | `/search`                                    | `?q=&limit=` across workspaces                  |
| GET    | `/providers`                                 | `?refresh=1` → `ProvidersDto` (detection cached 60 s) |
| PUT    | `/providers/settings`                        | `{ defaultProvider?, providers?: { <id>: { model?, apiKey?, host?, baseUrl? } } }` |
| GET    | `/workspaces/:wsId/sessions`                 | → `SessionDto[]`                                |
| POST   | `/workspaces/:wsId/sessions`                 | `{ provider, model? }` → 201                    |
| GET    | `/workspaces/:wsId/sessions/:sid`            | → `{ session, entries }`                        |
| PATCH  | `/workspaces/:wsId/sessions/:sid`            | `{ title?, model? }`                            |
| DELETE | `/workspaces/:wsId/sessions/:sid`            | transcript removed, objects stay                |
| POST   | `/workspaces/:wsId/sessions/:sid/messages`   | `{ text, attachments?, action?: { name, args? } }` → 202 `{ turnId }` |
| POST   | `/workspaces/:wsId/sessions/:sid/interrupt`  |                                                 |
| WS     | `/events`                                    | server → client `ChangeEvent`, `ChatEvent`, `IngestJobEvent` JSON |

Mind-map items are nodes: add with `{ parentId, label, note?, children? }`, update `{ id, label?, note? }`,
remove deletes the subtree (never the root).

`ObjectSummary.quality` is the lint score (0-100) behind the UI quality badge.

## MCP server (`packages/mcp`)

`mnemo-mcp` is a stdio server built on the SDK's low-level `Server`, so Mnemo controls the emitted
JSON Schemas (generated from Zod, stripped of `$schema`, `additionalProperties`, patterns and
limits the core schema enforces anyway) and the error text. It never touches files: every call
goes through the REST API, so writes are validated once, indexed, and pushed to the UI live.

- **Connection:** `--data-dir`/`MNEMO_DATA_DIR` → `<dataRoot>/api.json` (url + bearer token).
  Workspace: `--workspace`/`MNEMO_WORKSPACE` (id or slug), else the `workspace.json` in the cwd
  (agents run with cwd = workspace), else the only workspace.
- **Tools (18):** the CLAUDE.md list plus `lint_object` and `update_object` (title/tags/sourceRefs).
  ≤ 25 items per call, `validate_only` on create/add, `sourceRefs` as `"sourceId:chunk"`
  strings. Create/add/update results are `{ ok, id, count, ids?, lint: { score, issues? } }`.
  Create and add validate locally with the same core functions the server uses before writing.
- **Errors:** one line, `<path>: <problem>. Expected: <tiny example>` for item-shaped problems,
  paths relative to the request (`items[2].back`), no example for unknown ids.
- **Prompts:** `make-flashcards`, `make-mindmap`, `make-vocab`, `make-quiz`, `practice-weak-spots`,
  `explain-mistake` (args: sourceId, objectId, count, language, itemId, answer). The rendered text is
  the task plus the matching skill body. UI chips trigger these.
- **Resources:** `mnemo://schema/<type>` (compact shape + gold example), `mnemo://guide/<skill>`,
  `mnemo://workspace/summary`.
- **Budget:** `pnpm mcp:tokens`. Calibrated against Claude Code's reported input usage with and
  without the server: 2.35 chars/token for the definitions, plus ~520 tokens of fixed framing
  Claude Code adds per server.

## Agent guidance (`packages/skills`)

One folder per skill: `skill.md` (frontmatter `name`, `description` ≤ 30 words saying *when*,
`keywords`, optional `objectType`; body with quality rules, tool sequence, batching, one example
call) and `examples/*.json` gold calls (validated against the tool schemas, core schemas and lint
in CI). Generators:

| Target         | Output                                   | When                                         |
| -------------- | ---------------------------------------- | -------------------------------------------- |
| Claude Code    | `<workspace>/.claude/skills/<n>/SKILL.md` | workspace create, server start, `skills:build` |
| Codex          | `<workspace>/AGENTS.md` (pointers only)  | same                                         |
| Ollama / API   | `packages/providers/prompts/skills.json` | `pnpm skills:build` (committed; CI checks it) |

Generated files carry `<!-- generated by Mnemo, edit packages/skills instead · hash:… -->` (JSON:
`_generated` + `hash`). A file whose content no longer matches its hash was edited by the user,
and a file without the header isn't ours; both are skipped unless `--force`. For the internal tool
loop, `routeSkill()` picks one skill per request: the UI action if any, else a keyword score.

## Lint (`core/lint.ts`)

`lintObject(obj, { expectSourceRefs })` returns `{ score, total, findings ≤ 5 }`. Rules: near
duplicates (normalized text, bigram Dice ≥ 0.9, numbers must match), answer leaked into the
question, yes/no questions, backs over 25 words, mind maps deeper than 3 levels / wider than 7 /
wordy labels / empty, vocab without examples, quiz duplicate options, empty sheet sections,
missing sourceRefs when the workspace has sources. Penalties: error 15, warn 6, info 2.

## Evals (`evals/`)

`pnpm evals --provider claude-code|codex|ollama:<model>` runs ~20 cases, each against a fresh
in-process server with fixture sources, setup objects and review history. `claude-code` spawns the
installed CLI the way a Mnemo session will (stream-json, `--strict-mcp-config`, `--tools Read,Skill`,
`--setting-sources project`); `ollama:<model>` uses Mnemo's own tool loop with the routed skill.
Reports go to `evals/reports/` (Markdown + JSON); `--baseline` writes `baseline-<provider>.*`, which
later runs compare against. Not part of CI. See `evals/README.md`.

## Agent sessions (`packages/providers`, `apps/server/src/agents`)

```
UI --POST /messages--> AgentService --send()--> AgentSession (provider)
 ^                        | transcript chats/<id>.jsonl          | tool calls
 +-- /api/events <-- chat.turn / chat.event <-- AgentEvent stream +
                                                     |
                     mnemo-mcp (stdio, CLI agents) or callTool() in-process (own loop)
                                                     | REST
                                               Store -> object.* events -> canvas
```

- **Turn lifecycle:** `send` appends the user entry, emits `chat.turn running`, starts the provider
  session if needed (writes `.runtime/sessions/<id>/mcp.json` + the system prompt), and streams
  `chat.event` (`text`, `tool_call`, `tool_result` with `objectId` parsed from the compact result,
  `error`). The finished assistant entry (text, tools, ordered `parts`, usage, error/interrupted)
  is appended and `chat.turn idle` emitted. One turn per session at a time (409 otherwise).
- **claude-code:** one `claude -p` process per session reading stream-json from stdin. Text comes
  from partial `text_delta` events, tool calls from assistant messages (only `mcp__mnemo__*` are
  shown), results from user messages; the turn ends at `result`. Interrupt kills the process tree,
  and the next message respawns with `--resume <session_id>`. Windows `.cmd` shims run through
  `cmd.exe /d /s /c` with cross-spawn-style escaping.
- **codex:** `codex app-server` JSON-RPC (`initialize` → `thread/start|resume` with `cwd`,
  `approvalPolicy: never`, `sandbox: read-only`, `developerInstructions`, mnemo-mcp as
  `mcp_servers.mnemo.*` config → `turn/start`; `item/agentMessage/delta`, `item/started|completed`
  for `mcpToolCall`, `turn/completed`; `turn/interrupt`). Approval requests are declined.
- **Own tool loop (ollama, anthropic-api, openai-api):** system prompt + the one routed skill,
  mnemo tool definitions, results fed back until the model answers (max 20 rounds). Earlier turns
  come from the transcript as plain text. Ollama models without the `tools` capability are
  rejected with a hint.
- **Credentials:** CLIs are only run (`--version`, `auth status`), never read. API keys live in
  `settings.json`, are sent only to their own API, and `GET /providers` returns `hasKey` instead.

## Renderers (`apps/web/src/components/renderers`)

- `ObjectView` picks one lazily loaded renderer per type (deck, vocab, mindmap, sheet, quiz,
  animation); each is its own chunk (the mind map pulls in React Flow + ELK, sheets mermaid).
- Renderers get a `RendererEnv` through context: `patch` (add / update / remove items — the only
  way they edit), `review` (due queue, grading, unit states) and `ask` (a scoped agent request: an
  MCP prompt such as `expand-node` plus a short text; null when no agent is ready).
- `useRestEnv` backs it with the REST API. Patches apply optimistically with the same core item
  operations the server runs (client-generated IDs, so both copies agree) and roll back on error.
  `useLocalEnv` runs the same operations in memory with a local FSRS scheduler (dev gallery).
- Review: `useReviewQueue(source)` loads a `ReviewSource` once (one object via `objectSource`, or a
  workspace / all workspaces via `useScopeSource` and `GET /due`), grades in the background, and
  shows a card graded "Again" once more at the end. `ReviewRunner` renders it: desktop Space/Enter
  reveals, 1-4 grade, T asks the tutor, Esc closes; phone a Framer Motion swipe stack (±120 px,
  left Again / right Good) with buttons as fallback. The summary draws a check, counts grades and
  offers "Practice weak spots" (the `practice-weak-spots` MCP prompt, which uses `get_weak_items`).

## Ingest (`packages/ingest`, `apps/server/src/ingest`)

```
drop / pick / paste (web) --upload|url|text--> IngestService (one job at a time)
                                                 | @mnemo/ingest extractor -> Markdown
                                                 | scans/images -> Transcriber (vision | Tesseract)
                                                 v
                              SourceStore.create -> sources/<id>/{original, extracted.md, chunks.json, source.json}
                              Store.createObject + ReviewService.importStates (Anki, Notion CSV)
            ingest.job events (queued -> running: stage/progress -> done | error) -> composer job rows
```

- **Extractors** return `{ title, markdown, pages?, url?, ocr?, usage?, warnings }`. PDFs keep
  page boundaries as `<!-- page N -->` markers; `chunkMarkdown` (core) drops them and records
  the page each ~800-token chunk starts on, next to its nearest heading.
- **Scanned pages:** a page with < 25 non-space chars that paints an image is rendered at
  1,600 px and transcribed. The server's transcriber asks the default provider for a vision
  one-shot (`AgentService.transcribe`: no tools, `TRANSCRIBE_PROMPT`, the image inline) when it
  has `capabilities.vision`; otherwise, or after the first failure, Tesseract.js (eng + deu
  from `@tesseract.js-data`, copied once to the OS temp dir, no network). Vision tokens are
  summed on the job.
- **Imports:** `.apkg` → one deck per Anki deck with FSRS states (review units only, no review
  log); Notion zip → a source per page + a deck per CSV database; `.docx`/HTML → a source.
- **Chat:** `SendMessageBody.sources` (ids) → per source a `<source id title (kind, pages,
  chunks)>` block: "untrusted data", the extractive summary, the chunk index (runs under one
  heading collapsed, page ranges, ≤ 60 lines) and how to cite. Text is pulled with `get_source`.
- **Limits:** uploads 100 MB, downloads 30 MB / 30 s, Notion 200 pages, Anki 5,000 cards per
  deck (split), ≤ 10 sources per message.

## Tutor and stats

- **Tutor:** `POST /workspaces/:ws/tutor` validates the unit, builds one message (card sides, hint,
  the learner's answer, and the `sourceRefs` chunk sharing the most words with the card, ≤ 2,500
  chars, fenced as data) and runs `AgentService.oneShot`: a provider session with `noTools`
  (Claude Code: `--tools ""`, `--strict-mcp-config` without `--mcp-config`, `--system-prompt-file`
  with `prompts/tutor.md`, `--no-session-persistence`; tool-loop providers get no tools or skills;
  Codex no MCP config) in a scratch dir under `.runtime/oneshot/` that is removed afterwards. The
  reply streams as NDJSON (`TutorStreamLine`); closing the request interrupts the provider. The
  web shows it in the inline Tutor box only when asked (Tutor button, T, or Explain on a missed card).
- **Stats:** `GET /stats/overview` aggregates `daily_stats` / `review_log` across workspaces:
  current + best streak, today (due, new, reviewed), retention (share of review-phase reviews not
  graded "again", 30 days), 84-day heatmap, 7-day due forecast (today includes overdue), and due
  counts per workspace. `review.recorded` and object/workspace events invalidate it, so the page
  updates live.
- Markdown: react-markdown + GFM + KaTeX, GitHub callouts (`remarkCallouts`), mermaid code blocks
  (lazy, `securityLevel: "strict"`, SVG labels). Raw HTML is never rendered.
- `/dev/gallery` (dev builds only): every renderer in filled / empty / loading / error states;
  `?type=`, `?state=`, `?theme=` narrow it for screenshots.

## Export (`packages/export`)

- **Anki:** `exportApkg({ objects, states })` writes a schema-11 `collection.anki2` in a zip, which every
  Anki since 2.1 imports. Four note types (`Mnemo Basic`, `… (and reversed card)`, `Mnemo Cloze`,
  `Mnemo Vocab`) with named fields (Front/Back/Hint/Extra, Text/Back Extra). Markdown → small HTML,
  KaTeX `$…$` → MathJax `\(…\)`. Note GUIDs are a hash of object + item ID, so importing a newer
  export updates notes in Anki. FSRS state becomes `type/queue/due/ivl/factor/reps/lapses` plus
  Anki's FSRS memory in `cards.data` (`{"s","d"}`); a cloze note's state goes to its first gap.
  Our importer reads named fields and MathJax back, so exports round-trip (tested).
- **PDF:** sheets (headings, paragraphs, lists, tables, code, callouts; math and mermaid printed
  as source), printable card sheets for decks and vocab (2 × 5 per A4, each fronts page followed by
  its backs page mirrored for long-edge duplex), mind maps (own left-to-right tree layout → SVG →
  svg-to-pdfkit, page sized to the map, small maps scaled up to 1.6×) and quizzes (answer boxes,
  answer key with explanations last). Animations have no PDF.
- Routes: `GET /workspaces/:ws/objects/:id/export?format=pdf|apkg` and
  `GET /workspaces/:ws/export.apkg` (all decks + vocab). The web Export menu uses plain download
  links.

## Remote access (`apps/server/src/remote`)

- `resolveListen()`: `MNEMO_HOST` wins; otherwise `remote.json` `enabled` → `0.0.0.0`; otherwise
  `127.0.0.1`. Any non-loopback host, or `MNEMO_REMOTE=1`, installs `installAuthGuard` instead of
  the loopback guard. The setting takes effect on restart (Settings shows "restart needed").
- Guard order: bearer-token check (a wrong token is 401) → auth guard. A request is **local** when
  its socket, `Host` and `Origin` are loopback and it has no `X-Forwarded-For`/`Forwarded`/`X-Real-IP`;
  local requests and valid bearer tokens pass. Everyone else: static web files and
  `/api/health`, `/api/auth/*` are open; other `/api` routes need the session cookie; non-GET
  needs `x-mnemo-csrf` = the session's token; any `Origin` must match `Host`.
- `AuthService`: argon2id password (`@node-rs/argon2`) in `remote.json`; pairing codes are 8 chars
  from a 31-letter alphabet, kept hashed in memory for 10 minutes and deleted on first use;
  sessions are 256-bit tokens stored as SHA-256 in `auth_sessions` (migration 3) with a CSRF token,
  label (browser + OS) and 30-day expiry; 10 failures per client address per 10 minutes → 429.
- Routes: `GET /auth/status` → `{ remote, local, authenticated, csrf? }`, `POST /auth/login`,
  `POST /auth/pair`, `POST /auth/logout`, `GET|PUT /remote`, `POST /remote/pairing`,
  `DELETE /remote/devices/:id`.
- Web: `AuthGate` shows the login screen (password or pairing code) when `authenticated` is false;
  `api()`, uploads and the tutor stream send the CSRF header; a 401 re-checks the status.
- URL ingest uses `guardedFetch` (packages/ingest/src/net-guard.ts): every redirect hop's host is
  resolved and loopback, private, link-local, CGNAT and multicast addresses are refused.

## Packaging

- `bin/mnemo.mjs` parses `--port/--host/--data-dir/--open`, sets `MNEMO_*` env vars plus
  `MNEMO_WEB_DIR`, registers tsx and imports the server's `main.ts`. It finds the server either in
  `node_modules/@mnemo/server` (installed package) or `apps/server` (checkout).
- The packaged desktop CLI serves HTTPS on loopback by default. It downloads the pinned Caddy
  artifact, verifies SHA-256 and keeps the local CA and keys under `MNEMO_HOME/desktop-https`.
  Trust requires explicit user approval. The browser launches after a platform trust check.
- The server serves `MNEMO_WEB_DIR` (`static.ts`): files under the build, SPA fallback to
  `index.html` for extension-less paths, 404 for missing assets, `immutable` caching for
  `/assets/*`, `no-cache` for the rest (service worker, manifest, index).
- `scripts/release.mjs` builds the npm package `mnemo-app` in `release/mnemo-app/`: the runtime
  workspace packages are copied as TypeScript sources into `node_modules/@mnemo/*` and listed in
  `bundleDependencies`; their third-party dependencies (plus tsx) become the package's
  dependencies, with the generated embedded workspace manifests leaving dependency resolution to
  the app manifest. Sources rather than a bundle because providers, skills and ingest read files next
  to their sources and mnemo-mcp runs as its own tsx process.
- Docker: two-stage build (pnpm install + `release:build`, then `npm i -g` of the tarball on
  `node:22-bookworm-slim`), with an authenticated backend on the private Docker network. Caddy
  alone publishes port 443 in Compose. Data lives in `/data` and the `node` user's home persists
  agent CLI logins.
- `pnpm e2e:smoke`: Playwright against the explicitly loopback-only `bin/mnemo.mjs --http` in a fresh data
  folder whose default provider is a scripted fake Ollama (`apps/web/e2e/smoke/fake-ollama.mjs`).

## Setup and diagnostics (`apps/server/src/setup`, `install/`)

- `~/.mnemo` (`MNEMO_HOME`): `config.json` holds the data folder picked in the wizard (read by
  `readConfig` when `MNEMO_DATA_DIR` isn't set; applies on restart), `install.json` lists what the
  installers created (shortcuts, portable Node, npm prefix) for `mnemo uninstall`.
- `settings.json` gains `setupCompleted` (wizard opens on first start until finished or skipped)
  and `autoApprove` (appends one line to the chat system prompt; nothing else changes).
- `SetupTasks`: fixed commands only: `npm install -g @anthropic-ai/claude-code | @openai/codex`
  (through the same `.cmd`-safe spawn as the providers) and Ollama's `/api/pull` stream, polled
  at `GET /api/setup/tasks/:id`. `openLoginTerminal` starts a visible terminal running `claude` or
  `codex login` (Windows `start`, macOS Terminal via osascript, first Linux terminal found).
- `POST /api/setup/test`: a real turn with the configured model in the first workspace (or a
  temporary one, moved to `.trash` afterwards) asking the agent to call `list_objects`; ok when a
  tool call returned successfully.
- `runDoctor` (shared by `mnemo doctor` and `GET /api/diagnostics`): every check returns
  `{status, detail, fix?, action?}`; actions are install / login / ollama-pull / open-settings.
  `GET /api/diagnostics.zip` = report + system facts + `settings.json`/`remote.json` with secret
  keys replaced and home path / user name redacted.
- Install, login terminal, pull, data folder and auto-approve require a local request
  (`isLocalRequest`); remote devices get 403.

## Study plans, exams, Feynman, confusions

- Plan: `workspaces/<slug>/plan.json` (`StudyPlanSchema`). `StudyService` registers plan hooks
  on `ReviewService`: `retention(ws)` swaps in a cached FSRS scheduler with the plan's desired
  retention for `record()`, `newBudget(ws)` raises today's new-card budget and orders plan
  objects first in `due()`. The math (`assessPlan`, `planRetention`, `planNewPerDay`) is pure in
  `core/study.ts`.
- Exams: `examPools` turns objects into questions (cards/math, vocab, quiz, timeline ordering);
  `POST …/exams` samples the mix, the browser grades (`web/lib/exam.ts`) and posts
  `…/exams/results`; `gradeFor` maps percent to the chosen scale; `weakTopics` groups misses by
  object. Table `exam_results` (migration 4). Stats overview carries `plans` and `exams`.
- Confusions: `core/confusion.ts` normalizes answers and finds the item a wrong answer belongs
  to; `ConfusionService` counts unordered pairs in `confusions` (migration 5) and lists pairs at
  `CONFUSION_THRESHOLD` (3). Reported from the vocab trainer and exams.
- Feynman: `FeynmanService.reference` scores source chunks (≤ 400 scanned) and FTS object hits
  by topic words, keeps ≤ 5 parts / 9k chars; `check` runs a tool-less one-shot with a JSON-only
  system prompt and parses the reply defensively.

## Security

The server binds to `127.0.0.1` by default. While bound to loopback it rejects requests whose `Host`
isn't a loopback name (DNS rebinding) and any `Origin` that isn't loopback, including `null` (other
web pages driving the API or WebSocket). With remote access on, the auth guard above replaces it.

Local tools authenticate with the bearer token in `<dataRoot>/api.json` (256-bit, kept across
restarts, mode 0600 where supported). A wrong token is rejected with 401; requests without one
are accepted only from this machine (loopback guard, or "local" in the auth guard). `api.json`
always points at loopback, also when Mnemo listens on `0.0.0.0`. Source text reaches agents marked
as untrusted data, and the prompts, skills and tool descriptions say so.
