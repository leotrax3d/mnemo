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

## In progress

-

## Next

- Phase 3 (canvas / library UI): mount `QualityBadge` on object cards and headers (score is in
  `ObjectSummary.quality`); chat chips call the MCP prompts.
- Providers phase: use `packages/providers/prompts/skills.json` + `routeSkill()` in the Ollama/API
  tool loop; implement the Codex adapter after reading the installed `codex app-server` protocol
  (the evals `codex` provider is a stub, Codex isn't installed on the dev machine); run
  `pnpm evals --provider ollama:<model>` once an Ollama model is available (runner untested).
- After v0.1 (Phase 7), Phase 8 (one-click install + setup wizard) has top priority, then Phases 9–14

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

## Open questions

- Tool budget: accept ~2,720 real tokens, or drop `validate_only` from create tools / merge
  `list_sources` into `get_source` to reach < 2,500?

- Check Anthropic/OpenAI terms on using a user's local CLI subscription from a third-party open-source app before the public release.
- Should stats/streaks also be available across all workspaces (global dashboard)? Currently per workspace.
