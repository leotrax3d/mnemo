# Status

Update this file at the end of every work session.

## Done
- Spec (CLAUDE.md), design guide (docs/DESIGN.md), build prompts (PROMPTS.md)
- Phase 13: Plugin API 1.0.0, startup discovery, Settings permission approval and revocation,
  sandboxed tools and renderers, workspace storage and events, FSRS adapters, and text exporters.
- The first-party timeline plugin implements the deferred Phase 11 timeline, including date
  precision, drag and keyboard ordering, date practice, FSRS review and JSON export. Installation
  and removal take effect after restart. See [PLUGINS.md](PLUGINS.md) for the scaffolder and workflow.

- Phase 7: managed homeserver HTTPS and one-command bootstrap. Automatic npm publication is live.
- Phase 21.2–3: pre-migration snapshots, versioned files and SQLite, daily backups, CLI and Settings restore, and installer pre-update backups.
- Phase 22: shared palette, mindmap styles and chat progress from tool events. Rendering and motion coverage remain in progress.

- Phase 7 packaging: fixed Windows global npm installation and added a fresh-prefix Windows release gate.
- Phase 23.1: first-run setup, grouped sidebar and subject storage are enabled by default. The migration takes a backup first and preserves stable IDs. Legacy API aliases are available.
- Phase 21.4 and 23.4: core writes are recoverably journaled. Per-object history and revision-checked undo/redo work in the canvas. Trusted internal MCP changes record agent and turn. Native CLI attribution, grouped undo, and AI proposal review remain open.
- Phase 14 and 21.8: the portable archive codec validates content and excludes source material by default.

- Phase 7/8 follow-up: managed desktop HTTPS is the default. Explicit loopback HTTP is available for development and authenticated proxy backends. Windows package installation is verified on npm `0.1.5`. Live macOS trust and full Compose launch are still unverified.

- Phase 23.2: desktop chat centers when the canvas is closed, with saved tabs and a resizable canvas. Other chat refinements remain open.

- Phase 15.1: the progressive cloze plugin renders and grades four passes and exposes per-term review. Gallery, attempt tracking and shared skill/eval integration remain open.

- Phase 14: core archive export/import with conflict preview is available. Sources and managed image assets can be imported with explicit consent.
- Phase 16.3: concept sorting plugin implements deterministic grading with per-item review. Shared attempts, central evals and gallery are pending.

- Phases 15–20: plugin practice now records subject-local attempts without raw answers. Global stats, weak spots, confusion and daily mix integration remain open.

- Phase 14: expiring read-only HTTPS links are tested. Separate single-plugin archive API supports consent, validated preview, duplicate and skip. Plugin archive UI and mixed archives are open.
- Phase 17.2: safe deterministic step grading is implemented. The player and hint workflow remain open.
- Phase 18.1: sentence-builder plugin with deterministic grading and attempt recording is tested. Gallery, central evals and touch drag are pending.

- Phase 19.2: isolated memory palace with ordered recall, review and local attempts. Cross-object item links and shared room selection remain open.

- Phase 20.2: the Review picker runs the real due FSRS plan in order, with a configurable duration estimate. Knowledge map and cross-mode daily mix remain open.
- Phase 22.5–6: mind-map lint warns about more than five explicitly assigned hues. Review cards use their subject hue.
- Phase 23.2: chat slash actions queue real commands and send only on explicit submit.
- Phase 21.6 baseline: seeded fixture generator and `pnpm bench` (apps/server/bench) with measured baseline, findings and proposed budgets in [PERFORMANCE.md](PERFORMANCE.md). No tuning yet; the object list (per-request lint) and startup indexing are the top hotspots.
- Phase 21.5: Object History reviews trusted agent item-removal proposals by selector and count,
  with revision checks and explicit confirmation before acceptance or rejection.
- Phases 15–20 integration (HANDOFF next slice 3, `claude/15-modes-integration`): the four
  learning-mode plugins (progressive cloze, concept sorting, sentence builder, memory palace)
  are built from source in `apps/server/src/learning-modes.test.ts`, which pins attempt
  storage (outcomes only, idempotent retries) and the current daily-mix contract. Each mode has a
  dev gallery section (initial and checked state, 390 px covered by the phone E2E project), a
  skill in `packages/skills` with a gold example, and two eval cases. The evals runner can
  install reference plugins (`plugins`) and check them (`expect.pluginCreates`).

- Phase 14: Plugin objects have consent-gated web export and import (preview, Duplicate/Skip, no Replace). Missing or incompatible plugins show the server's preflight error.
- Phase 14: mixed subject archives. Subject export adds plugin records (v2 data-only, exact plugin
  version) only with source consent plus a second "include plugin data" opt-in. Preview lists
  plugin rows and cannot apply them without consent; import preflights every plugin record
  (exact active version + schema) before any write. Plugin files, permissions and review history
  are never included. Server tests and Playwright specs (desktop + 390 px) cover this.
- Phase 14: read-only, expiring, revocable share links for plugin objects reuse the in-memory link
  store and require explicit consent. Playwright covers plugin archive export/import, conflicts,
  missing/incompatible plugins and plugin share links.

- Phase 21.5: Agent `update_items` on items the user changed last, or on more items than the threshold, queues a revision-bound proposal with a field-level before/after diff. Accept applies the exact patches through the journal. Follow-up on `claude/21-proposals-next`: `update_mindmap_node` on user-authored nodes and agent `add_items` above the threshold also queue proposals (diff shows old/new parent label for node moves). The user can accept a subset of an update or addition proposal (checkboxes in Object History). Decisions reach the agent once, as `userChanges` lines in a `[Mnemo context]` block on the next turn in that subject. Two eval cases cover pending results (`edit-pending-user-items`, `mindmap-pending-user-node`).

- Phase 21.7 (`claude/21-i18n-de`): German (`apps/web/src/i18n/de.ts`, "du") is a full translation of `en.ts` and is typed `Messages`, so a missing key also fails typecheck. `i18n/parity.test.ts` lists keys missing in or extra to a language and placeholder mismatches; **when another agent adds an `en.ts` key, add the German string in the same merge**. Settings has a General tab with a language picker (System default, English, Deutsch), stored in `localStorage` (`mnemo.locale`), applied without reload (`LocaleBoundary` remounts the tree; open dialogs survive because their state lives in Zustand) and sets `<html lang>`. Learning objects and chats are never translated. Hardcoded strings in settings/plugins and the dialog/sheet close labels now use `t()`; an automated scan of `apps/web/src` found no other hardcoded user-facing English (remaining literals are format examples such as `km/h`, `ABCD-2345`, `es`). Agent-facing prompts `mindmap.askNodeCards`/`askMapCards` stay English on purpose. Playwright `e2e/language.spec.ts` covers switching, persistence and browser-language detection on desktop and 390 px. No axe checks exist in the repo yet (Phase 21.9 not done); not run. Not covered: server-sent error messages and plugin-provided renderer text remain English.

## Contract changes

- 2026-11-30 [claude] (`claude/21-i18n-de`): new `Messages`-typed catalog `de.ts`; `i18n/index.ts` now exports `LOCALES`, `catalogs`, `useLocale`, `setLocalePreference`, `getLocalePreference`, `initLocale`, `detectBrowserLocale`, `resolveLocale`. New en keys: `settings.general`, `settings.plugins`, `language.*`, `plugins.*`.
- 2026-11-30 [claude]: DB migration 10 adds `kind` and `payload` to `item_removal_proposals`. `PATCH .../items` from a trusted agent turn may return 202 `PendingItemProposal`. Proposal listings include `kind` and, for updates, `diff: ItemChangeDiff[]`. Core exports `itemsById`.
- 2026-11-30 [claude] (`claude/21-proposals-next`): DB migration 11 rebuilds `item_removal_proposals` (kinds `add-items`, `mindmap-node`; columns `decided_at`, `accepted_ids`, `delivered`). New route `POST .../objects/:id/mindmap-node` (`MindmapNodeEditBody`), which `update_mindmap_node` now uses instead of PUT. `POST .../items` from a trusted agent turn may return 202. Proposal review body accepts optional `itemIds` (update/add only, 400 otherwise). `AppContext.proposals` is shared; `AgentServiceOptions.userChanges` feeds the context block. Core exports `editMindmapNode`, `mindmapParentLabel`, `MindmapNodeEdit`. Eval cases accept `setupAuthor` (default `agent`: seeded objects count as agent-written).

## Handoff

- Beta checkpoint on `codex/beta-handoff`. See [HANDOFF.md](HANDOFF.md) for verified
  behavior, remaining contracts and the next implementation steps.
- Phases 14–24 remain open. Ten have working slices and Phase 24 is specified.

## In progress

- [claude] Integration branch `claude/beta-integration` (2026-11-30) merges Phase 14 sharing, Phase 21.5 proposals, learning-mode integration and the performance baseline. Next: run evals with a real provider; offline HTML deck study page (optional Phase 14); stats/weak-spot/daily-mix contract for plugin modes.

## MVP

Phases 0–4, 2b and 8, plus Phase 21 parts 2–5 (migrations, backups, undo/history and AI change
review). The other phases are outside the MVP scope. The refocus and palette foundations
inform the ongoing implementation. See the [public roadmap](ROADMAP.md).

## Dogfooding

Record the workflow, the friction and how often it recurs. Use recurring friction to prioritize
work after the MVP.

## Needs you

- Complete the maintainer [name and trademark checklist](NAMING.md) before public release.
- Complete the provider [legal review](LEGAL.md) before public release.
- Enable private vulnerability reporting in the GitHub repository settings.

## Next

- Managed desktop HTTPS shipped in npm `0.1.6`. The native Tauri installer, tray and updater are still open under Phase 8.
- Phase 14 optional: export a deck as a self-contained offline HTML study page.
- Extend agent proposals to other qualifying writes and show a verifiable diff.
- Phase 21.6 tuning: cache object quality per revision, incremental indexing, then pagination/virtualization per PERFORMANCE.md; make the `large` bench profile finish.
- Continue independent slices in the [implementation order](IMPLEMENTATION-ORDER.md).
- Learning modes in shared stats, weak spots and daily mix: no clean seam exists yet. Proposed
  contract: (1) `GET /workspaces/:wsId/stats` gains `pluginAttempts: { plugin, attempts,
  correct, total }[]` over the requested days, from `plugin_attempts`; (2) `WeakItem` gains an
  optional `plugin` field, and `reviews.weak` merges items with repeated incorrect attempt outcomes
  (last 30 days) and `plugin_reviews` lapses; (3) the daily mix adds due `plugin_reviews` items as
  steps with `mode: <plugin name>` and passes plugin weak items as `weak`. This changes
  `@mnemo/core` API types, so land it on its own branch first. Also filter plugin skills from
  generated agent files when the plugin is not installed (`Skill.plugin` is available for that).

## Roadmap overview
- 0–7: v0.1 (scaffold → release), 2b: agent guidance
- 8: one-click install + setup wizard (top priority after v0.1)
- 9–14: study plan/exam, Feynman + confusion, occlusion/timeline/math, command palette, plugins, sharing
- 15–20: learning modes: active recall, understanding, application, language, memory techniques, knowledge map + daily mix
- 21: hardening & community (usage limits, migrations, backups, undo, AI change review, performance, German UI, copyright-safe sharing, accessibility, community files, crash reports, name check, MVP scope)

- 22: color, visual styles & motion (run right after Phase 4)
- 23: refocus: Claude-like learning chat, user-created subject groups, full editors, co-learning (run right after Phase 4, with 22)
- 24: tutor mode (measure → plan → teach → practice → retain), optional per topic, after 23 and 9

## Contract changes

- The subject API is available on `/api/subjects` in subject mode. The existing workspace routes remain compatibility aliases.
- 2026-11-30 (claude): `POST /api/subjects/:id/archive.mnemo` accepts `includePluginData: true`
  (with `includeSourceMaterial: true`). Subject archive preview returns `pluginObjects[]`
  (`{ id, title, type, version, status, revision, existing?, plugin: true }`) and import choices
  must cover plugin record IDs too. New `POST|DELETE /api/subjects/:id/plugins/:name/objects/:uuid/share-links[/:linkId]`
  (body `{ expiresInMinutes, includeSourceMaterial: true }`).
- `@mnemo/core` exports `PLUGIN_RENDERER_MODULE` (moved from the server's plugin routes; served
  unchanged at `/api/plugins/:name/renderer.mjs`). `Skill` has an optional `plugin` from
  `plugin:` frontmatter. Four new skill names are in `SKILL_NAMES`. Eval cases accept `plugins`
  and `expect.pluginCreates`. Plugin tool names are deterministic, so skills reference them
  directly; renaming a plugin manifest changes its tool names and must update the skill.

## Decisions log
- 2026-11-28: Claude Code and Codex use the same spec and coordinate work through STATUS.md and per-task branches.
- 2026-11-28: Design update: no status dots, colorful content (user-set workspace colors, AI picks from a 12-hue palette), shared style vocabulary for lines/shapes, and much more motion, especially live build-up while the AI generates. The PNG mockups are outdated until Phase 22 regenerates them.
- 2026-11-26: Name "Mnemo", MIT license, local-first, shadcn/ui + lucide, Geist, zinc theme, subtle gamification, swipe review on phone.

## Open questions
- Check Anthropic/OpenAI terms on using a user's local CLI subscription from a third-party open-source app before the public release.
