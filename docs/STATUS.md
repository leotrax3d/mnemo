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

- Phase 14: expiring read-only HTTPS object links and their export-menu controls are tested. Plugin object archives remain open.
- Phase 17.2: safe deterministic step grading is implemented. The player and hint workflow remain open.
- Phase 18.1: sentence-builder plugin with deterministic grading and attempt recording is tested. Gallery, central evals and touch drag are pending.

- Phase 19.2: isolated memory palace with ordered recall, review and local attempts. Cross-object item links and shared room selection remain open.

- Phase 20.2: the deterministic planner and subject API use real due FSRS reviews, recorded item timings and study-plan exam priority.
- Phase 22.5: mind map lint warns about more than five explicitly assigned hues.

## In progress





- [codex] Phase 20.2, connect daily mix to the real due queue – branch codex/20-daily-mix-api – since 2026-11-30


- [codex] Phase 21.5, AI change proposal decision and conflict policy – branch codex/21-proposal-policy – since 2026-11-30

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
- Connect the portable archive codec to subject routes and the import conflict preview.
- Define the shared edit operation path before wiring full editors, undo and AI change proposals.
- Continue independent slices in the [implementation order](IMPLEMENTATION-ORDER.md).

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

## Decisions log
- 2026-11-28: Claude Code and Codex use the same spec and coordinate work through STATUS.md and per-task branches.
- 2026-11-28: Design update: no status dots, colorful content (user-set workspace colors, AI picks from a 12-hue palette), shared style vocabulary for lines/shapes, and much more motion, especially live build-up while the AI generates. The PNG mockups are outdated until Phase 22 regenerates them.
- 2026-11-26: Name "Mnemo", MIT license, local-first, shadcn/ui + lucide, Geist, zinc theme, subtle gamification, swipe review on phone.

## Open questions
- Check Anthropic/OpenAI terms on using a user's local CLI subscription from a third-party open-source app before the public release.
