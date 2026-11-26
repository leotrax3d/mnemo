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

## In progress

-

## Next

- Phase 2: MCP server (talks to the running server's REST API; needs a local API token from the
  data root, not built yet)
- Phase 2b (agent guidance: skills, MCP prompts/resources, lint, evals) comes right after the MCP server
- After v0.1 (Phase 7), Phase 8 (one-click install + setup wizard) has top priority, then Phases 9–14

## Roadmap overview
- 0–7: v0.1 (scaffold → release), 2b: agent guidance
- 8: one-click install + setup wizard (top priority after v0.1)
- 9–14: study plan/exam, Feynman + confusion, occlusion/timeline/math, command palette, plugins, sharing
- 15–20: learning modes: active recall, understanding, application, language, memory techniques, knowledge map + daily mix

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

## Open questions

- Check Anthropic/OpenAI terms on using a user's local CLI subscription from a third-party open-source app before the public release.
- Should stats/streaks also be available across all workspaces (global dashboard)? Currently per workspace.
