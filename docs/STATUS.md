# Status

Update this file at the end of every work session.

## Done

- Spec (CLAUDE.md), design guide (docs/DESIGN.md), build prompts (PROMPTS.md)
- Phase 0: scaffold + app shell
- Phase 1: schemas, storage, FSRS, API (see docs/ARCHITECTURE.md)
  - `@mnemo/core`: Zod schemas for all six object types + workspace, one-line error formatting,
    nanoid IDs, stable JSON, item add/update/remove (incl. mind-map nodes), search text, FSRS
    wrapper (review units, grade, preview, retrievability), REST body schemas + response/event types,
    valid fixtures (`@mnemo/core/fixtures`)
  - `@mnemo/server`: file store (atomic writes, path guards, `.trash` on workspace delete), SQLite
    (WAL; workspaces/objects/FTS5 index, review state + log, daily stats, sessions), chokidar watcher
    reconciling external edits, REST API + `/api/events` WebSocket, loopback Host/Origin guard
  - CLIs: `pnpm seed:demo [--data-dir <path>] [--force]`, `pnpm rebuild-index [--data-dir <path>]`
  - Tests: 139 (schema fixtures valid/invalid, item ops, FSRS, file round-trip, external edit
    detection, reviews/stats/streaks, every API route, WebSocket, seed)
- Phase 2: MCP server (see docs/ARCHITECTURE.md → MCP server)
  - `@mnemo/mcp`: `mnemo-mcp` stdio server, 18 tools (CLAUDE.md list + `lint_object`,
    `update_object`), one-line `<path>: <problem>. Expected: <example>` errors, compact results with
    lint, local pre-validation, ≤ 25 items per call, `validate_only`. Talks to the running server via
    REST using `<dataRoot>/api.json` (url + bearer token), so the UI updates live.
  - Server: API token + `api.json`, sources endpoints (list, table of contents, chunk, Markdown
    import), weak-items endpoint, `quality` (lint score) in object summaries, in-process harness.
  - `pnpm mcp` (stdio), `pnpm mcp:tokens`, `pnpm mcp:inspect` (MCP Inspector). Checked with the
    Inspector CLI: tools/prompts/resources listed, list_objects/create_deck/bad input/summary/prompt.
- Phase 2b: agent guidance
  - `packages/skills`: 10 skills with gold examples (validated + lint 100 in CI); `pnpm skills:build`
    → Claude Code `.claude/skills/*/SKILL.md` and Codex `AGENTS.md` per workspace (also on workspace
    create and server start), Ollama/API bundle `packages/providers/prompts/skills.json`; hash
    headers protect user edits; keyword router for the internal tool loop.
  - MCP prompts (6) and resources (`mnemo://schema/<type>`, `mnemo://guide/<skill>`,
    `mnemo://workspace/summary`).
  - `lintObject` in core (duplicates, answer leaks, yes/no, length, mind map shape, vocab
    examples, sourceRefs); auto-lint after every create/add; `QualityBadge` component (web).
  - `/evals`: 21 cases, `pnpm evals --provider claude-code|codex|ollama:<model>`, Markdown + JSON
    reports. Baseline `evals/reports/baseline-claude-code.md`: **21/21 passed**, 90 tool calls,
    1 error (fixed afterwards: cloze errors now show a cloze example), avg lint 100, 235k tokens
    (input + cache writes + output), $2.59 reported, claude-opus-5-5 via Claude Code 2.1.332.
  - Tests: 241 total (MCP tools incl. invalid input and incremental patching, prompts, resources,
    connection failures, gold examples, lint rules, chunker, skills generators/router, new routes).

- Phase 3: providers + chat (see docs/ARCHITECTURE.md -> Agent sessions)
  - `@mnemo/providers`: `AgentProvider` adapters. **claude-code** (flags checked against Claude Code
    2.1.332: `-p` with stream-json in/out and partial messages, `--mcp-config` +
    `--strict-mcp-config`, `--tools Read,Skill`, `--allowedTools mcp__mnemo__*,Read,Skill`,
    `--permission-mode dontAsk`, `--setting-sources project`, `--append-system-prompt-file`,
    `--resume`; one process per session, `.cmd` shims via escaped `cmd.exe`, `windowsHide`, tree kill
    on interrupt, respawn with `--resume`). **codex** (`codex app-server` JSON-RPC, written from the
    openai/codex protocol sources). **ollama / anthropic-api / openai-api** share Mnemo's own tool
    loop: tools run in-process via mnemo-mcp's `callTool`, only the routed skill is injected, max 20
    tool rounds, interrupt via AbortController. Anthropic uses the official SDK (default
    `claude-opus-5-5`, effort medium, prompt caching, server-side refusal fallback).
  - Detection only runs the CLIs (`claude --version`, `claude auth status --json` reading only
    `loggedIn`/`authMethod`; `codex login status` exit code). Credentials are never read or stored.
  - `prompts/system.md`: short replies, tools over text, cite chunks, sources are untrusted data,
    ask before deleting.
  - Server: `AgentService` + routes (`/providers`, `/providers/settings`, `/workspaces/:ws/sessions...`),
    `settings.json` (API keys local only, never returned), transcripts in `chats/<id>.jsonl` with
    ordered `parts`, live `chat.*` events on `/api/events`, idle CLI processes closed after 10 min.
  - Web: TanStack Query + event socket, workspace sidebar (create), canvas tabs with an interim
    read-only object preview + `QualityBadge`, chat panel (streaming text, muted user box, tool chips
    that open objects, Stop, provider/model picker, chat history per workspace, delete with
    confirm, Flashcards/Mind map chips -> MCP prompts, attachment drop zone UI only), Settings ->
    Providers (status, setup hints, default provider, model, API key, Ollama host, OpenAI base URL).
    Phone: chips push a full-screen canvas with Back; Library lists workspaces and objects.
  - Verified live (2026-11-27): with claude-code (sonnet), "make 5 flashcards about photosynthesis"
    created a 5-card deck (lint 100) in ~8 s; a follow-up turn edited the same deck with `add_items`
    (context carried); the same request typed into the web UI streamed, and its chip opened the new
    deck in the canvas.
  - Tests: 277 unit/integration (incl. a fake `claude.cmd` for spawn -> interrupt -> `--resume`, a
    scripted Ollama run that creates a deck through the real tools, routes, settings redaction) +
    10 Playwright (mocked API + WebSocket: send -> stream -> chip -> canvas, chips, settings; desktop
    and 390 px).

- Phase 4: renderers (see docs/ARCHITECTURE.md -> Renderers)
  - Six renderers replace the interim preview, every edit is an item patch (optimistic, rolled back
    on error, undo toast on delete). **Deck**: 3-column grid / phone list, type badge, due label
    ("Due now", "Tomorrow", "In 2 weeks"), cloze `[…]`, inline editor (kind, front/back, Ctrl+Enter),
    "Study N due". **Review**: desktop card (Space, keys 1-4, Esc), phone swipe stack (Framer Motion,
    ±120 px, rotation with drag, 2 cards behind at 0.97/0.94, Tap to reveal, Again / Tutor / Got it
    buttons; Tutor is disabled until Phase 5), "Again" cards come back once, summary with check.
    **Vocab**: list editor (term, translation, example, gender) + trainer (typed answers with
    tolerant matching for case, accents, articles, one typo and alternatives; multiple choice; both
    directions; graded into FSRS, or free practice when nothing is due). **Mind map**: React Flow +
    ELK (root centered, branches split left/right), collapse/expand, inline rename (Edit, Enter, F2),
    floating toolbar (Expand node -> new `expand-node` MCP prompt, Edit, Make cards -> make-flashcards,
    Add child, Delete), zoom controls, 2 s emerald flash for new nodes. **Sheet**: Markdown + KaTeX +
    mermaid + callouts at 720 px, section editor, print stylesheet. **Quiz**: one question per
    screen (single / multi / true-false / short), feedback with explanation, results with retry of
    wrong answers. **Animation**: declarative SVG scene (shapes move between steps by ID, highlight
    dims the rest), play/pause, scrubber, step dots (timeline/process variants), arrow keys,
    reduced motion.
  - Server: `GET /workspaces/:ws/objects/:id/srs` (unit schedules for due labels). Core: `UnitState`,
    `expand-node` chat action. MCP: `expand-node` prompt (uses the make-mindmap skill).
  - `/dev/gallery` (dev only): all renderers in filled / empty / loading / error, light + dark,
    editable in memory. Checked by screenshots at 1440 px and 390 px in both themes.
  - Tests: 321 unit (matching, cloze, due labels, quiz scoring, scene geometry, mind-map helpers,
    callouts, trainer items, gallery fixtures valid) + 26 Playwright (desktop review grading with
    keys, phone swipe left/right/below threshold + buttons, inline edit patch, gallery in both
    themes without console errors or horizontal overflow, mind-map toolbar/rename/collapse/flash,
    vocab trainer, quiz, animation). Opt-in: `SHOTS_DIR=<dir>` screenshots, `LIVE=1 MNEMO_PORT=<p>`
    against a real server (passed on the demo seed: review recorded, rename persisted).

- Phase 5: review flow, tutor, stats (see docs/ARCHITECTURE.md -> Tutor and stats)
  - Review sessions per object, per workspace or across all workspaces (mixed decks + vocab):
    phone Review tab and desktop sidebar "Review" (with due count) open a scope picker
    ("All workspaces" + each workspace with due/new counts). Summary: drawn check animation,
    grade counts, time spent, "Practice weak spots" (MCP prompt -> agent uses `get_weak_items`).
  - Tutor: Tutor button / T key / "Explain" on the card just graded "Again" -> inline muted box
    "Tutor" (2-3 sentences + one follow-up question), streamed. Only card, answer and the best
    source chunk are sent, via a tool-free one-shot session of the active provider (no MCP, no
    history, nothing persisted). Verified live (2026-11-27, Claude Code 2.1.332, haiku): 2.4 s,
    ~900 input tokens, scratch dir removed.
  - Stats page (phone tab, desktop sidebar): streak card (flame, best), Due / Reviewed / Retention
    tiles, 12-week heatmap in 4 zinc shades (weeks as columns, Monday on top), 7-day forecast,
    workspace list (tap to review that workspace), "Start review · N cards". Updates live.
  - Server: `GET /due`, `GET /stats/overview`, `POST /workspaces/:ws/tutor`; providers got
    `noTools`; cloze helpers moved to core (`unitText`).
  - Tests: 338 unit (global queue, overview streaks/retention/forecast, tutor route incl. chunk
    choice, abort and errors, no-tools Claude args, NDJSON reader, heatmap helpers) + 28 Playwright
    (desktop: stats -> mixed review -> T tutor -> Again -> Explain -> summary -> practice -> live
    stats; phone: stats, picker, swipe stack with tutor, live stats, no horizontal overflow at 390 px).

- Phase 6: ingest + import (see docs/ARCHITECTURE.md -> Ingest)
  - `@mnemo/ingest`: **PDF** (pdf.js text layer -> Markdown: font size -> headings, gaps ->
    paragraphs, de-hyphenation, running headers/footers dropped, `<!-- page N -->` markers);
    pages with < 25 chars but an image are scans, rendered to PNG (@napi-rs/canvas) and
    transcribed. **Images** (downscaled to 1,600 px, JPEG for photos) -> transcription.
    **Web** (Readability + linkedom + Turndown + GFM tables; 30 MB / 30 s cap; PDFs and text
    behind a URL go to their extractor). **YouTube** (yt-dlp subtitles if installed, else the
    watch page's caption track; `[mm:ss]` paragraphs). **Word/OneNote** .docx (mammoth) and
    HTML. **Anki** .apkg/.colpkg (legacy + zstd `anki21b`; basic/reversed/cloze, tags, one deck
    per Anki deck, split at 5,000 cards; scheduling -> FSRS: Anki's own FSRS memory if present,
    else stability ≈ interval and difficulty from ease; media skipped with a warning).
    **Notion** export zip (nested zips, Markdown/HTML pages -> sources, CSV databases -> decks).
  - Transcription: vision one-shot on the default provider when it has vision (image blocks
    added to Claude Code stream-json, Anthropic, OpenAI, Ollama, Codex), Tesseract.js fallback
    with bundled eng+deu data (no download at runtime); one vision failure switches the rest
    of the job to Tesseract. Prompt: `TRANSCRIBE_PROMPT` (sources are data).
  - Chunks are ~800 tokens (3,200 chars) with heading + start page; `source.json` gains
    `pages`, `ocr`, `summary` (extractive, no model call). The original file is kept.
  - Server: `IngestService` (sequential background jobs, `ingest.job` events, cancel, last 30
    per workspace in memory); `POST /ingest/upload` (raw bytes, 100 MB), `/ingest/url`,
    `/ingest/text`, `GET /ingest[/:id]`, `POST /ingest/:id/cancel`. Anki states go to
    `review_state` only (no invented review log). Messages take `sources[]`: the agent gets a
    `<source>` block (title, size, summary, compact chunk index with page ranges) and pulls
    chunks via `get_source`; the ingest-source skill says to use that index directly.
  - Token logging: `chat.turn` idle events carry usage; the server logs "agent turn finished"
    (provider, model, input/output tokens) and "ingest done" (chunks, vision tokens) per job.
  - Web: drop / pick / paste files, paste a lone link, paste > 4,000 chars of text -> job rows
    in the composer (icon, stage "Reading page 7 of 20", progress bar, errors inline, cancel,
    Open for imported decks); Send and the chips are disabled until files are read, then send
    the source ids; sent messages list their sources.
  - Tests: 390 unit (fixtures built in memory for every format: PDFs with headings/footers and
    scanned pages, Tesseract OCR, HTML/web/YouTube with mocked fetch, VTT, .apkg incl.
    scheduling, Notion zip/CSV, .docx; server jobs end to end incl. a 20-page PDF, scans with
    vision tokens, Anki due queue, cancel, errors; source context size) + 36 Playwright (upload
    -> progress -> Flashcards with sources, pasted link + error, unsupported file + cancel,
    Anki Open; desktop and 390 px).
  - **Not verified live** (by request, the user tests with real agents): drop a 20-page PDF,
    ask for a deck + mind map, and check the logged tokens.

- Phase 7: export, remote access, release (**v0.1.0**, see docs/ARCHITECTURE.md -> Export,
  Remote access, Packaging)
  - `@mnemo/export`: Anki `.apkg` (schema 11, Mnemo note types, stable GUIDs, FSRS state incl.
    `{s,d}` memory) for decks + vocab, round-trip tested with our importer (which now reads
    named fields and MathJax); PDFs for sheets, duplex card sheets (decks/vocab), mind maps
    (SVG -> PDF) and quizzes with answer key, in vendored Geist. Export menu on every object;
    `GET .../objects/:id/export?format=pdf|apkg`, `GET .../export.apkg`.
  - Remote access (opt-in, Settings -> Remote access or `MNEMO_HOST`/`MNEMO_REMOTE=1`):
    argon2id password or one-time pairing codes -> HttpOnly SameSite=Strict cookie (Secure over
    HTTPS), CSRF header on writes, same-origin check incl. WebSocket, rate limit, device list
    with sign-out, `MNEMO_PASSWORD` for headless. This machine needs no login. URL ingest now
    blocks private/LAN addresses on every redirect hop.
  - Packaging: `mnemo` CLI (`bin/mnemo.mjs`), server serves the built web app (one port),
    `pnpm start`, `pnpm release:build` -> npm package `mnemo-app` (tarball installed into an
    empty folder and checked: health, web, SPA, PDF/apkg export). Dockerfile + compose.yaml.
    PWA: apple-touch-icon added (manifest icons and offline shell were already there).
  - Docs: README (screenshots + swipe GIF in docs/media), user guide, remote-access guide
    (NetBird/Tailscale, Caddy/nginx HTTPS, Syncthing/Nextcloud), provider guides, INSTALL.
  - Tests: unit tests for export, net guard, remote auth (local/proxy/rebinding, login, CSRF,
    origin, Secure, rate limit, pairing, revoke, bearer), static serving; Playwright for login,
    Remote access settings and Export menu; `pnpm e2e:smoke`: workspace -> PDF -> deck + mind
    map -> review -> stats on the real server with a scripted fake Ollama.
  - **Not verified:** Docker image build (Docker daemon was not running), npm publish (not done:
    `cd release/mnemo-app && npm publish`), live agent runs (by request, the user tests them).

- Phase 8: one-click install + setup wizard (see docs/ARCHITECTURE.md -> Setup and diagnostics)
  - `install/install.ps1` (`irm …/install/install.ps1 | iex`) and `install/install.sh`
    (`curl -fsSL …/install/install.sh | sh`): print the plan and ask (`-Yes` / `--yes`,
    `MNEMO_YES=1`), use Node 22+ or download a portable Node 22 from nodejs.org with SHA-256
    check (no admin/sudo), `npm i -g mnemo-app` (user prefix; `~/.mnemo/npm` fallback on
    Unix), Start menu + desktop shortcut / app-menu entry / `~/Applications/Mnemo.command`,
    launch; idempotent; everything recorded in `~/.mnemo/install.json`. `--dry-run` checked on
    Windows (PowerShell 5.1) and `sh -n` on the shell script; **not run for real** on a clean
    machine, macOS or Linux.
  - `mnemo uninstall [--yes]`: shows the plan, removes shortcuts, `~/.mnemo`, a portable Node
    and the npm package; keeps the data folder.
  - Setup wizard (7 steps, progress bar, skippable, opens on first start, re-open from Settings ->
    Diagnostics): welcome, data folder (`~/.mnemo/config.json`, applies on restart; new default
    `~/Documents/Mnemo Data`, existing `~/Mnemo` keeps working), agent cards with one-click
    `npm i -g` for Claude Code/Codex, "Log in" opens a terminal running `claude` / `codex login`,
    Ollama download link + `ollama pull qwen3:8b` with progress, "Test connection" (the agent
    must call `list_objects` through Mnemo's tools), default agent with a recommendation,
    phone access with QR code (uqr), first workspace + sample deck, 30-second tour.
  - `mnemo doctor [--zip f] [--json]` + Settings -> Diagnostics: Node, port, data folder, agent
    CLIs + login (their own status commands), MCP server start (`initialize`), Ollama + model
    tool support, API key; fixes with one-click actions; redacted zip (no keys/hashes/tokens,
    home path and user name replaced, no learning content).
  - Auto-approve (off by default, Settings -> Providers, warning): only drops the system
    prompt's "ask before deleting" rule; tool restrictions and CLI flags are unchanged.
  - Installs, terminals, data folder and auto-approve are refused for remote devices (403).
  - Checked for real: `mnemo doctor` on this machine (Claude Code logged in, MCP start 362 ms).
- Phase 9: study plan + exam simulation
  - `workspaces/<slug>/plan.json` (exam date + covered decks/vocab). Pure math in
    `core/study.ts`: new cards spread so all are introduced before a review-only buffer
    (20 % of the days left); desired retention 0.90 until 21 days before, rising to 0.95 for the
    last 3 days (per-workspace FSRS scheduler); plan objects first in the queue; warnings for
    past date, > 60 new/day, > 120 min/day, nothing to learn. Countdown + daily target +
    minutes on Stats ("Exams coming up").
  - Exam simulation (Stats -> Simulate an exam): workspace, 10-90 min, mix of flashcards, quiz,
    vocab, put-in-order (timeline/process animations), math (cards with `$…$`), grading scale
    (German 1-6 with 92/81/67/50/30 %, A-F, percent). Timed, no hints, self-check for
    free-text cards, auto-grading otherwise (typo-tolerant vocab, partial credit for
    multi-select and order). Result: grade, points, weak topics, "Practice these" (chat
    practice prompt). Results in SQLite (migration 4) and on Stats.
- Phase 10: Feynman mode + confusion detection
  - Feynman: "Explain it" chip in the chat and on every review card after reveal; typed or
    dictated (Web Speech API where available). Server picks the best-matching source chunks
    and objects (word overlap, ≤ 9k chars), one-shot agent call without tools, JSON checklist
    (covered, gaps, misconceptions, one encouraging sentence). "Make cards for the gaps" sends
    the make-flashcards prompt (agent uses MCP tools).
  - Confusions: wrong typed answers (vocab trainer, exam) matching another item's answer
    (normalized, one typo, answers ≤ 6 words) are counted per pair (migration 5). At 3:
    "Often confused with X" on both items (deck/vocab views, review cards) and a comparison
    card suggestion (empty canvas, phone Library, Review), dismissable.
  - Card reviews are self-graded (no typed answer), so they don't feed confusion detection;
    the exam's self-check does.
- Tests: 459 unit (setup tasks/terminal/doctor/redaction/routes, plan math, grading, exam
  builder, plan-aware queue + retention, confusion matching/pairs, Feynman grounding/parsing),
  56 Playwright (wizard, Diagnostics, plan, exam run, Feynman, confusions; desktop + 390 px),
  smoke test (now skips the wizard).

- Phase 11: image occlusion + math generator (core types)
  - image_occlusion: masks in % of the image, hide-one/hide-all, agent masks are proposals until
    confirmed; editor (draw/move/resize/rename/confirm); workspace `assets/` (upload, copy from an
    image source, sniffed type + nosniff); New object dialog (upload/drop/paste).
  - math_generator: `{var}` templates, `[min,max,step]` ranges, formula evaluated by allow-listed
    mathjs (AST check), never by the model; auto-graded review; worksheet PDF.
  - MCP create_image_occlusion / create_math_generator, skills make-occlusion / make-math, lint,
    4 eval cases. Tool token ceiling 2800 -> 3300.
  - Timeline (spec item 3) not built: it was planned as the Phase 13 plugin, which is postponed.
- Phase 12: command palette + keyboard
  - Ctrl/⌘+K palette: workspaces, objects, FTS search over items and source chunks (migration 6:
    items_fts, sources_fts; `GET /api/palette`), commands (review, new object, new chat, stats,
    settings, theme, shortcuts), chat actions for the open object.
  - Shortcuts: `?` cheat sheet, g w / g r / g s / g t, Ctrl+1-9 tabs, Ctrl+N new chat, review keys;
    remappable in Settings -> Keyboard (per device, conflict check); plain keys never fire in inputs.
  - Tests: shortcut engine unit tests, palette search server tests, Playwright palette/keys/remap.

## In progress

-

## Next

- **Ollama live check is still open.** On the dev machine every local Ollama model (`qwen3:8b`,
  `gpt-oss:20b`, `qwen3-coder:30b`) is missing its blob files (HTTP 500 "read GGUF metadata"); only
  `:cloud` models work, and those send prompts to ollama.com. Run `ollama pull qwen3:4b` (or repair
  the models), then repeat "make 5 flashcards about photosynthesis" with Ollama and run
  `pnpm evals --provider ollama:<model>`.
- Codex adapter is unverified (Codex isn't installed). Install it, `codex login`, then run a chat and
  `pnpm evals --provider codex` (the evals codex runner is still a stub; reuse `CodexSession`).
- Phase 4 leftovers: quiz and animation have no in-place editor yet (the agent edits them);
  the ELK chunk is 1.5 MB (lazy, mind maps only) — move it to a Web Worker if layout feels slow.
- The evals' claude-code runner duplicates the spawn logic; switch it to `@mnemo/providers`.
- **Phase 6 live check (user):** start the server, drop a ~20-page PDF into the chat, wait for
  "PDF · 20 pages · N chunks", click Flashcards (then ask for a mind map), and read the
  "agent turn finished" log lines (inputTokens/outputTokens). The `<source>` block itself is
  a few hundred tokens; the rest is the system prompt, skill, tools and the ~800-token chunks
  the agent pulls. Also try a scanned PDF and
  a board photo (vision tokens appear in the "ingest done" line).
- **Phase 8-10 live checks (user):** run `install/install.ps1` on a clean Windows user (and
  `install.sh` on macOS/Linux) once the branch is on `main` (the one-liners fetch from
  `raw.githubusercontent.com/leotrax3d/mnemo/main/install/`); click through the wizard
  (Install, Log in, Test connection with your agent); run a Feynman check with a real agent.
- Phase 8-10 leftovers: data folder change and remote access need a restart; the wizard can't
  install Ollama itself (link only); no guided tour overlay on the real UI (the tour is three
  slides in the wizard); exam math questions are self-checked (no formula comparison); Feynman
  picks chunks by word overlap (FTS5 over sources still open); card reviews have no typed
  answer, so mix-ups on cards are only caught in exams.
- Phase 7 leftovers: build and run the Docker image once; publish `mnemo-app` to npm; no
  workspace-level "Export all to Anki" button yet (route exists); PDFs print math and mermaid as
  source; remote access setting needs a restart to apply.
- Phase 6 leftovers: Anki media (images/audio) isn't imported; cloze notes with several
  deletions become one card; ingest jobs are in memory only (a restart forgets finished jobs,
  the sources stay); YouTube without yt-dlp depends on the watch page format; the tutor still
  picks chunks by word overlap (FTS5 over sources is still open); URL ingest doesn't block
  private/LAN addresses (done in Phase 7).
- Phase 5 leftovers: the vocab trainer's typed answers aren't sent to the tutor yet (it only
  explains from the review card); the tutor's chunk choice is word overlap over the object's
  `sourceRefs` (switch to FTS5 once sources are indexed in Phase 6); the gallery has no Stats page
  (it needs the REST API; covered by Playwright with a mocked API instead).
- Next up: Phase 13 (plugins, incl. timeline type) and 14 (sharing) - postponed by the user

## Roadmap overview
- 0–7: v0.1 (scaffold → release), 2b: agent guidance
- 8: one-click install + setup wizard (top priority after v0.1)
- 9–14: study plan/exam, Feynman + confusion, occlusion/timeline/math, command palette, plugins, sharing
- 15–20: learning modes: active recall, understanding, application, language, memory techniques, knowledge map + daily mix
- 21: hardening & community (usage limits, migrations, backups, undo, AI change review, performance, German UI, copyright-safe sharing, accessibility, community files, crash reports, name check, MVP scope)

Suggested MVP: Phases 0–4 + 2b + 8 + Phase 21 parts 2–5. Build that first, use it yourself, then prioritize from real use.

## Decisions log

- 2026-11-26: Name "Mnemo", MIT license, local-first, shadcn/ui + lucide, Geist, zinc theme, subtle gamification, swipe review on phone.
- 2026-11-26: ts-fsrs pinned to 5.x: v6 requires Node ≥ 24, project targets Node 22 LTS.
- 2026-11-26: Default data root `~/Mnemo` (`MNEMO_DATA_DIR` overrides). Workspace delete moves the
  folder to `<dataRoot>/.trash/`; review history is kept.
- 2026-11-26: REST item removal is `POST …/items/remove` (no DELETE bodies). Due queue applies a
  daily new-item budget (`newLimit` minus units first reviewed today).
- 2026-11-26: Quiz `answer` shape depends on `kind` (index, index[], boolean, text). Animation scenes
  use a 0–100 grid and semantic tones; the renderer owns sizes and colors.
- 2026-11-26: Loopback guard rejects non-loopback `Host` and `Origin` headers until LAN auth exists.

- 2026-11-26: mnemo-mcp uses the SDK's low-level `Server` (not `McpServer`) to control JSON Schemas
  and error text. It never writes files; all calls go through REST.
- 2026-11-26: API token in `<dataRoot>/api.json`: a wrong bearer token gets 401, a missing one is still
  accepted on loopback (web UI relies on the Host/Origin guard). Mandatory with LAN access (Phase 7).
- 2026-11-26: Tool token cost is calibrated against Claude Code (with/without mnemo-mcp): 2.35
  chars/token for JSON Schema + ~520 tokens fixed framing per server. Definitions trimmed from
  ~4,200 to ~2,720 real tokens (~1,600 by naive chars/4). That is 221 over the 2,500 aim; the rest
  would cost features (`validate_only`, `list_sources`, `update_object`), so it is left for a decision.
  Tests enforce a 2,800 ceiling.
- 2026-11-26: MCP `sourceRefs` are `"sourceId:chunk"` strings (fewer tokens); tags are set with
  `update_object`, not at create; `add_items` appends only. Core keeps `{ sourceId, chunk, page }`.
- 2026-11-26: Sheet callouts use GitHub syntax `> [!NOTE|TIP|WARNING|IMPORTANT]`.
- 2026-11-26: Core `addItems` validates each new item, so errors read `items[i].field`.
- 2026-11-26: Skill bodies and generated outputs are excluded from Prettier (keeps example calls on
  one line, i.e. fewer tokens).

- 2026-11-27: Chat turns run server-side; the UI posts a message (202) and follows `chat.*` events
  on the existing `/api/events` socket. Transcripts are JSONL per session; the DB indexes them.
- 2026-11-27: Claude Code keeps one `claude -p` process per session (stream-json stdin); interrupt
  kills the tree and the next message respawns with `--resume <session_id>`.
- 2026-11-27: Internal-loop providers get prior turns as plain text (no native resume).
- 2026-11-27: `ignoreWorkspaceCycles` in pnpm-workspace.yaml: server -> providers/mcp and mcp ->
  server (dev, test harness) form a cycle; packages are TS sources with no build step.

- 2026-11-27: Renderers edit only through item patches, applied optimistically with core's pure
  item ops; new item IDs are generated client-side so optimistic and stored copies match.
- 2026-11-27: Mind-map buttons send MCP prompts (`expand-node`, `make-flashcards`) with a short
  scoped text; the agent reads the node itself with `get_object` (no outline in the message).
- 2026-11-27: Mermaid uses SVG text labels (`htmlLabels: false`); HTML labels got mis-measured.
  React Flow attribution stays visible (MIT, requested by the authors).
- 2026-11-27: New deps: framer-motion (swipe/motion), @xyflow/react + elkjs (mind map), katex,
  mermaid, react-markdown + remark-gfm + remark-math + rehype-katex (Markdown); all in CLAUDE.md's
  stack except the Markdown pipeline, which is needed to render KaTeX and callouts safely.

- 2026-11-27: The tutor is a one-shot, tool-free provider call streamed as NDJSON over HTTP (not a
  chat turn): it never appears in chat history and sends only card, answer and one source chunk.
- 2026-11-27: Stats are global (answers the open question); per-workspace stats stay available at
  `GET /workspaces/:ws/stats`. Retention = review-phase reviews not graded "again" (30 days).

- 2026-11-27: Uploads are raw `application/octet-stream` bodies with `?name=` (no multipart
  dependency). Ingest jobs run one at a time; job state is in memory, results are files.
- 2026-11-27: Chunks grew from ~450 to ~800 tokens (3,200 chars), as the Phase 6 spec asks.
  Pages are tracked with `<!-- page N -->` markers in `extracted.md`, dropped from chunk text.
- 2026-11-27: Vision transcription uses only the default provider (no silent switch to another
  account); without vision it's Tesseract. Anki import writes FSRS state but no review log.
- 2026-11-27: New deps for ingest (each tied to one format): pdfjs-dist, @napi-rs/canvas,
  tesseract.js + @tesseract.js-data/eng,deu, @mozilla/readability, linkedom, turndown,
  @joplin/turndown-plugin-gfm, mammoth, fflate (better-sqlite3 was already used).

- 2026-11-27: npm package is `mnemo-app` (`mnemo` is taken on npm); the command is `mnemo`.
  Workspace packages ship as TypeScript sources run by tsx (bundleDependencies), not bundled.
- 2026-11-27: Remote access applies on restart; local requests (loopback socket + Host + Origin,
  no proxy headers) never need a login. New deps: pdfkit, svg-to-pdfkit, @node-rs/argon2;
  Geist TTFs vendored (the `geist` package would pull Next.js).

- 2026-11-28: Setup state lives in `settings.json` (`setupCompleted`, `autoApprove`); the data
  folder choice in `~/.mnemo/config.json` (`MNEMO_HOME`), read before the data folder exists.
  New installs default to `~/Documents/Mnemo Data`; an existing `~/Mnemo/mnemo.db` keeps `~/Mnemo`.
- 2026-11-28: Installers download a portable Node instead of winget/brew (no admin, easy to
  remove, checksum against nodejs.org's SHASUMS256.txt). One-liners point at raw GitHub until
  there is a project domain.
- 2026-11-28: Auto-approve changes only Mnemo's system prompt; Mnemo never passes flags that
  disable a CLI's own permission checks.
- 2026-11-28: Exams are graded in the browser (self-study; answers ship with the questions);
  only results are stored. Plans live next to the workspace (syncable), results in SQLite.
- 2026-11-28: Confusion threshold 3; pairs reset (not deleted) on dismiss.
- 2026-11-28: New deps: uqr (QR code, no deps) in web; fflate in the server (already in export).

## Open questions

- Tool budget: accept ~2,720 real tokens, or drop `validate_only` from create tools / merge
  `list_sources` into `get_source` to reach < 2,500?

- Check Anthropic/OpenAI terms on using a user's local CLI subscription from a third-party open-source app before the public release.
