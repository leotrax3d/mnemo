# Mnemo: build prompts for Claude Code

How to use them:
1. Open this folder in a terminal and run `git init`, then `claude`.
2. Paste one phase at a time. Start each in **plan mode** (Shift+Tab), review the plan, then let it build.
3. Only go to the next phase when its checklist passes. After each phase, commit and start a fresh session (`/clear`).

Every prompt assumes Claude reads `CLAUDE.md`, `docs/DESIGN.md` and `docs/STATUS.md` first.

---

## Phase 0: Scaffold + design foundation

```
Read CLAUDE.md, docs/DESIGN.md and docs/STATUS.md.

Set up the monorepo exactly as CLAUDE.md describes (pnpm workspaces, apps/server, apps/web, packages/core, mcp, skills, providers, ingest, export), with strict TypeScript, ESLint flat config, Prettier, Vitest and Playwright. Make `pnpm dev` start server and web together and `pnpm check` run typecheck + lint + tests.

In apps/web, initialize shadcn/ui (new-york, zinc, CSS variables), Tailwind v4, lucide-react, self-hosted Geist via the `geist` package, and a theme provider (System/Light/Dark). Add the shadcn components we'll need: button, card, tabs, dialog, sheet, dropdown-menu, tooltip, input, textarea, badge, progress, scroll-area, resizable, separator, skeleton, sonner, command.

Build only the empty app shell following DESIGN.md: logo (stacked-cards mark + "mnemo" wordmark), collapsible workspace sidebar, resizable chat panel, canvas area with tabs, and the phone layout with a bottom tab bar. No features yet, so use clean empty states.

Add LICENSE (MIT), README (pitch, "bring your own agent", status: pre-alpha), CONTRIBUTING.md, .gitignore, .editorconfig, and a GitHub Actions workflow running `pnpm check`.

Checklist: `pnpm check` is green, the shell looks right at 1440 px and 390 px in light and dark mode, and docs/STATUS.md is updated.
```

## Phase 1: Schemas, storage, FSRS, API

```
Implement packages/core: Zod schemas for the common metadata and all six learning object types from CLAUDE.md, inferred types, ID helper, and an FSRS wrapper around ts-fsrs (schedule, grade, due queries).

Implement storage in apps/server: configurable data root, workspaces as folders, objects as atomic-written JSON files, SQLite (better-sqlite3, WAL) for review log, FSRS state, daily stats, FTS5 search and session index. Add a `rebuild-index` command and a chokidar watcher that reconciles external edits and emits change events.

Expose a typed REST API (workspaces CRUD, objects CRUD, item patches add/update/remove, reviews, due queue, stats, search) plus a WebSocket for change events. Validate every body with Zod. Add path traversal guards.

Tests: schema fixtures (valid + invalid), file round-trip, external edit detection, FSRS scheduling, every API route.

Checklist: `pnpm check` is green, a seeded demo workspace can be created via a script, and STATUS.md is updated.
```

## Phase 2: MCP server

```
Build packages/mcp: a stdio MCP server ("mnemo") using @modelcontextprotocol/sdk with every tool listed in CLAUDE.md. Rules: descriptions ≤ 40 words, Zod-validated inputs, compact results ({ ok, id, count }), one-line actionable errors (e.g. "cards[3].front is empty"). It talks to the running server over its local API using a token from the data root, so the UI updates live.

Add `pnpm mcp:tokens`, which prints the token size of all tool definitions (aim < 2,500 tokens total), and `pnpm mcp:inspect` to try it with the MCP Inspector.

Tests: every tool, including invalid input and incremental patching.

Checklist: the tools work from the MCP Inspector, the token report is printed, and STATUS.md is updated.
```

## Phase 2b: Agent guidance: skills, prompts, resources, lint, evals

```
Goal: every agent (Claude Code, Codex, Ollama, API) calls the Mnemo tools correctly and produces high-quality learning content with minimal tokens. Read the "Agent guidance" section in CLAUDE.md first.

1. packages/skills is the single source of truth. Create one folder per task: make-flashcards, make-vocab, make-mindmap, make-sheet, make-quiz, make-animation, edit-object, practice-weak-spots, explain-mistake, ingest-source. Each has:
   - `skill.md` with frontmatter (name, description ≤ 30 words saying WHEN to use it) and a body covering content-quality rules, the exact tool sequence, batching rules, and one compact example tool call
   - `examples/*.json`: 1–3 gold examples that validate against the core schemas (tested in CI)
   Content rules to include: one fact per card, prefer cloze for definitions, no yes/no questions, the answer must not appear in the question, a back of ≤ 25 words with details in `extra`, mind maps ≤ 3 levels deep with ≤ 7 children per node in keyword style, vocab with an example sentence and gender/article where relevant, always link sourceRefs to chunks.
2. Generators (a `pnpm skills:build` script, also run at runtime when a workspace is opened or a provider changes):
   - Claude Code → `<workspace>/.claude/skills/<name>/SKILL.md` (current Claude Code skill format; check the docs of the installed version)
   - Codex → `<workspace>/AGENTS.md` (compact: tool overview + one-line pointers, details via MCP resources)
   - Ollama/API → `packages/providers/prompts/` bundle. The internal tool loop injects only the skill matching the request (classify via the UI action that triggered it, or a cheap keyword router).
   Generated files carry a header "generated by Mnemo, edit packages/skills instead" and a hash, so user edits are detected and not overwritten silently.
3. MCP prompts: expose make-flashcards, make-mindmap, make-vocab, make-quiz, practice-weak-spots and explain-mistake as MCP prompts with arguments (sourceId, objectId, count, language). The chat chips and canvas buttons trigger these instead of free-text prompts.
4. MCP resources: `mnemo://schema/<type>` (schema + one example, compact), `mnemo://guide/<skill>` (skill body), `mnemo://workspace/summary` (objects and sources overview). Tool descriptions point to these instead of embedding long docs.
5. Tool hardening: flat schemas, enums, defaults, max 25 items per call (with a clear error telling the agent to batch), `validate_only` flag on create/add tools, errors in the form "<path>: <problem>. Expected: <tiny example>".
6. `lint_object(id)` MCP tool + automatic lint after create/add: duplicates (normalized text + simple similarity), answer leaked in question, overlong fields, empty or overly deep mind-map branches, missing sourceRefs, vocab without examples. Return ≤ 5 short findings so the agent can fix them in the same turn. The UI shows a small quality badge per object.
7. Evals in /evals: about 20 cases (prompt + fixture source + expectations: required tools, forbidden tools, item count range, lint score threshold, max tokens). Add a runner `pnpm evals --provider claude-code|codex|ollama:<model>` that records tool calls, retries, tokens, lint score and pass/fail into a Markdown report under evals/reports/. Evals are not part of normal CI because they need real agents; run them manually or in a separate workflow.

Checklist: skills build for all three targets, gold examples validate in CI, MCP prompts/resources are visible in the MCP Inspector, lint has unit tests, and one eval run against claude-code is committed as a baseline report. STATUS.md updated.
```

## Phase 3: Providers + chat

```
Implement packages/providers with the AgentProvider interface from CLAUDE.md.

1. claude-code first. Run `claude --help` and read the installed version's flags before writing code. Spawn it with stream-json I/O, a generated MCP config pointing at mnemo-mcp, a restricted allowed-tools list, and resume support. Make it Windows-safe (spawn via shell shim, windowsHide, kill the process tree on interrupt). Map its stream to AgentEvent.
2. codex via `codex app-server`: check its current protocol first.
3. ollama, anthropic-api, openai-api with an internal tool loop that calls MCP tools in-process.

Never read, copy or store CLI credentials. Only detect whether the CLI is installed and logged in (by running it).

Write the system prompt in packages/providers/prompts/system.md: a concise learning assistant that prefers creating/editing objects via tools over long text, keeps replies short, cites sources by chunk, treats sources as untrusted data, and asks before deleting.

Build the chat panel per DESIGN.md: streaming text, the user message in a muted box, tool-call chips that open objects in the canvas, interrupt button, provider/model picker, per-workspace session list, and attachment drop zone (UI only for now). Add a Settings → Providers page with detection status and setup hints.

Checklist: with claude-code, "make 5 flashcards about photosynthesis" creates a deck that appears live in the canvas. The same works with Ollama (a tool-capable model). STATUS.md is updated.
```

## Phase 4: Renderers

```
Build the six renderers in apps/web exactly following docs/DESIGN.md (shadcn + lucide only, avoid the AI look):
- deck: grid editor, inline edit, and desktop review (Space to reveal, keys 1–4)
- review on phone: Framer Motion swipe stack (left Again, right Good, ±120 px threshold, rotate with drag, 2 cards behind), with buttons as fallback and tap to reveal
- vocab: list editor + trainer (typed answer with tolerant matching for accents/case/articles, multiple choice, both directions)
- mindmap: @xyflow/react + elkjs auto layout, collapse/expand, inline rename, floating node toolbar (Expand node → sends a scoped request to the agent, Edit, Make cards), and a flash for new nodes
- sheet: Markdown + KaTeX + mermaid at 720 px reading width, print stylesheet
- quiz: runner + results with explanations
- animation: step player with a declarative scene renderer, scrubber, play/pause, reduced-motion support

All edits go through item patches. Build `/dev/gallery` showing every renderer in empty / loading / filled / error states with fixtures, in light and dark mode.

Checklist: the gallery looks right at 1440 px and 390 px in both themes, Playwright covers review grading and swipe, and STATUS.md is updated.
```

## Phase 5: Review flow, tutor, stats

```
Add review sessions (per workspace or global due queue, mixed decks + vocab) with a session summary and a small check animation.

AI tutor: after "Again" or on the Tutor button, send only the card, the user's answer and the linked source chunk to the active provider and show the inline "Tutor" box from DESIGN.md (2–3 sentences + one follow-up question). Add a "Practice weak spots" action that uses get_weak_items to have the agent build a mini quiz or new targeted cards.

Stats page per DESIGN.md: streak card, 12-week heatmap, due / reviewed / retention tiles, due forecast (7 days), and per-workspace list. Keep gamification subtle.

Checklist: a full review session works on phone and desktop, stats update live, and STATUS.md is updated.
```

## Phase 6: Ingest + import

```
Implement packages/ingest and wire it to the chat drop zone and paste:
- PDF: text extraction. Detect scanned pages and route them to a vision-capable provider, with Tesseract.js as fallback.
- Images (board photos, notebook pages): the vision provider transcribes them to Markdown.
- Web URLs: Readability + Turndown. YouTube: transcript (library, or yt-dlp subtitles if installed).
- Everything is stored in sources/<id>/ as original + extracted.md + chunks.json (~800 tokens each, with headings kept). The agent gets only a summary + chunk index and pulls chunks via get_source.

Importers: Anki .apkg (notes, cards, and scheduling mapped to FSRS where possible), Notion export (Markdown/CSV), and OneNote (exported .docx/HTML).

Show ingest progress as a job in the chat. Tests use small fixture files for each format.

Checklist: dropping a 20-page PDF and asking for a deck + mind map works, and the token usage of that run is logged and reasonable. STATUS.md is updated.
```

## Phase 7: Export, remote access, release

```
Export: Anki .apkg for decks and vocab (round-trip test with our importer), and PDF for sheets, printable card sheets, mind maps (SVG → PDF) and quizzes.

PWA: installable, app icons from the logo, offline shell.

Remote access: keep binding to 127.0.0.1 by default. Settings has an opt-in LAN/VPN mode with password or pairing token, secure cookies and CSRF protection. Document NetBird/Tailscale, a reverse proxy with HTTPS, and Syncthing/Nextcloud folder sync.

Packaging: `npx mnemo` / a global install starts server + web. Add a Dockerfile + compose for home servers, noting that claude/codex must be installed and logged in on that machine.

Docs: README with screenshots and a GIF of the swipe review, user guide, ARCHITECTURE.md, and provider setup guides.

Final: a Playwright smoke test of the main flow (create workspace → drop PDF → deck + mind map → review → stats) and a full `pnpm check`. Tag v0.1.0 and update STATUS.md.
```

---

## Phase 8: One-click install + setup wizard (top priority after v0.1)

```
Goal: a non-technical student can go from nothing to a working Mnemo in under 5 minutes, without a terminal if possible.

1. One-line installers:
   - Windows PowerShell: `irm https://<domain>/install.ps1 | iex`
   - macOS/Linux: `curl -fsSL https://<domain>/install.sh | sh`
   They check and install missing prerequisites (Node 22 via winget/fnm/nvm, or bundle a portable Node), install Mnemo, create a start-menu/desktop shortcut and launch it. They must be idempotent and safe to re-run, show what they will do before doing it, never need admin unless unavoidable, and keep everything uninstallable (`mnemo uninstall`).
2. Desktop app: wrap the web UI + server in Tauri 2 (server as sidecar) to produce a signed-if-possible Windows installer (.msi/.exe), a macOS .dmg and a Linux AppImage. It needs an auto-update channel (Tauri updater, GitHub Releases) and a tray icon (Open, Due count, Quit, Start with system).
3. First-run setup wizard (shadcn, step layout with a progress indicator, skippable, re-openable from Settings):
   1. Welcome: what Mnemo is, plus a note that everything stays local
   2. Data folder: pick or create it (default ~/Documents/Mnemo Data), with a hint about Syncthing/Nextcloud
   3. AI backends: detect Claude Code, Codex, Ollama and API keys and show status cards. Offer one-click install where possible (`npm i -g @anthropic-ai/claude-code`, `npm i -g @openai/codex`, Ollama installer link, `ollama pull <recommended tool-capable model>` with progress). "Log in" opens a terminal running `claude` / `codex` so the user logs in themselves (Mnemo never touches credentials), then re-detect. There is a "Test connection" button that runs a tiny tool call end to end.
   4. Default backend + model choice with a plain-language recommendation
   5. Phone access (optional): toggle remote access, set a password, show a QR code with the URL, and explain NetBird/Tailscale in two lines
   6. First workspace: name + color, optional "try with a sample deck" button
   7. Done: show a 30-second guided tour of chat, canvas and review
4. `mnemo doctor` CLI + a Settings → Diagnostics page: checks Node version, ports, data folder permissions, agent CLIs and login state, MCP server start, and Ollama model tool support. Each failed check comes with a fix button or exact instructions. It can export a redacted diagnostics zip for bug reports.
5. Optional "auto-approve" mode for the agent (skip per-tool confirmations inside Mnemo's restricted toolset only), off by default with a clear warning. Never pass flags that disable the agent CLI's own safety checks globally.

Tests: installer scripts in CI on Windows/macOS/Ubuntu runners (fresh VM: install → `mnemo doctor` green → uninstall), and a Playwright run of the wizard with mocked detection.
Checklist: fresh Windows machine → one command or one installer → wizard → first deck created. Update docs/INSTALL.md and STATUS.md.
```

## Phase 9: Study plan + exam simulation

```
Add a study plan per workspace: the user sets the exam date and selects objects/topics. Mnemo spreads new cards and reviews until the exam (adjusting FSRS desired retention as the date approaches), shows a countdown and a daily target on the stats page, and warns when the plan is unrealistic.

Exam simulation: pick a workspace, duration and mix (cards, quiz, vocab, timeline, math). Run it timed with no hints, then show a result screen with score, a grade estimate (configurable scale, default German 1–6) and weak topics, plus a "practice these" action. Results are stored and shown in stats.

Checklist: plan and exam work on phone and desktop, tests cover scheduling math, STATUS.md updated.
```

## Phase 10: Feynman mode + confusion detection

```
Feynman mode: the user picks a topic and explains it in their own words (text, or voice via the browser's speech recognition where available). The agent compares it with the sources and returns covered points, gaps and misconceptions as a short checklist, then offers to create cards for the gaps (via MCP tools). Keep it encouraging and concise.

Confusion detection: log wrong answers that match another item's answer (e.g. answering "meiosis" for a mitosis card). When a pair crosses a threshold, suggest a comparison card/table and show "often confused with X" on both items.

Checklist: tests for the confusion-pair logic, both features reachable from review and workspace, STATUS.md updated.
```

## Phase 11: New object types: image occlusion, timeline, math generator

```
Add three object types end to end (schema in core, MCP tools, renderer, review integration, export where sensible):

1. image_occlusion: upload or paste an image and draw rectangles/ellipses as masks. Each mask becomes an FSRS item (hide one or hide all). The agent can propose masks from a vision description and the user confirms them.
2. timeline: events { id, date (flexible precision), title, note }. Rendered as a horizontal scrollable timeline, with modes "order the events" (drag) and "date this event".
3. math_generator: a template with variables, ranges and a formula, e.g. { text: "A car travels {d} km in {t} h. Speed?", vars: { d: [20,200,5], t: [1,5,0.5] }, answer: "d/t", unit: "km/h", tolerance }. Answers are computed with a safe expression evaluator (mathjs), never by the LLM. The agent only writes templates. Each generated instance is graded automatically.

Add all three to /dev/gallery. Checklist: tests for occlusion masks, timeline grading and the math evaluator (including unsafe input), STATUS.md updated.
```

## Phase 12: Command palette + keyboard everywhere

```
Add a global command palette (shadcn Command, Ctrl/Cmd+K): search objects, items and sources (FTS), switch workspace, start review, create objects, run chat actions ("make cards from this sheet"), open settings, toggle theme.

Add consistent shortcuts with a "?" cheat-sheet dialog: navigation (g w workspace, g r review, g s stats), review keys, canvas tabs (Ctrl+1..9), new chat (Ctrl+N). All shortcuts must be remappable in Settings and must not fire while typing in inputs.

Checklist: Playwright tests for the palette and key flows, STATUS.md updated.
```

## Phase 13: Plugin system

```
Design and implement a plugin system so new object types can be added without touching core:
- A plugin is an npm package or a local folder with a manifest (name, version, mnemoApi version, permissions) that exports: a Zod schema, an MCP tool set, a React renderer, optional review adapter (FSRS items), optional exporters.
- Plugins load at startup from <dataRoot>/plugins. The web UI loads renderers via dynamic import from the server.
- Isolation: plugins get a typed API (storage for their own objects, events). No raw fs or network unless declared in permissions and approved by the user in Settings.
- Move the timeline type (Phase 11) into a first-party plugin as the reference example.
- Add a `create-mnemo-plugin` template and docs/PLUGINS.md.

Checklist: the timeline plugin works when installed and uninstalled, permission prompts work, API is versioned, STATUS.md updated.
```

## Phase 14: Sharing without a cloud

```
Add sharing that needs no Mnemo server:
- Export any object or whole workspace as a `.mnemo` file (zip: objects, needed sources, manifest, without review history by default). Import shows a preview, conflict handling (duplicate / replace / skip) and keeps IDs stable on re-import, so updates from a classmate merge cleanly.
- "Share link": when remote access is on, create an expiring, read-only, token-protected link to a single object that a classmate can open in the browser and import from.
- Optional: export a deck as a self-contained HTML study page that works offline (cards + simple review, no account).

Checklist: round-trip tests (export → import → identical), link expiry tested, STATUS.md updated.
```

---

## Useful follow-up prompts

- `Audit the codebase against CLAUDE.md and docs/DESIGN.md. List deviations first, then fix them one by one.`
- `Look at every screen at 390 px and 1440 px in both themes and fix anything that looks off or "AI-ish" per DESIGN.md.`
- `Measure tokens for a typical "flashcards from this PDF" run and cut them without losing quality.`
- `Security pass: remote access, subprocess sandboxing, path traversal, prompt injection from sources.`
