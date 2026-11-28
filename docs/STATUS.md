# Status

Update this file at the end of every work session.

## Done
- Spec (CLAUDE.md), design guide (docs/DESIGN.md), build prompts (PROMPTS.md)
- Phase 13: Plugin API 1.0.0, startup discovery, Settings permission approval and revocation,
  sandboxed tools and renderers, workspace storage and events, FSRS adapters, and text exporters.
- The first-party timeline plugin implements the deferred Phase 11 timeline, including date
  precision, drag and keyboard ordering, date practice, FSRS review and JSON export. Installation
  and removal take effect after restart. See [PLUGINS.md](PLUGINS.md) for the scaffolder and workflow.

## In progress

- Phase 7/8 follow-up: one-command installation on a PC or homeserver with managed HTTPS.
  A private LAN client needs to trust the local issuer once. Keep the application port private.

- Refocus audit and sequencing for the remaining prompts. See
  [implementation order](IMPLEMENTATION-ORDER.md) for dependencies and parallel slices.
- Phase 21.2: startup and watcher migrate legacy learning files after a snapshot. Database
  upgrades use the same backup gate. The subject group model is tested. Phase 23.1 directory
  cutover, APIs and UI are in progress.
- Phase 21.3: snapshot and fresh-directory restore work through the CLI and Settings, with daily
  scheduling. Official installer pre-update integration is in progress.
- Phase 22.1–2: status indicators use labeled icons and workspaces use palette tiles. The shared
  palette, contrast checks and style vocabulary are implemented. Renderer style adoption is pending.
- Phase 21.10: issue/PR templates, community policies, changelog and maintainer-triggered draft
  release workflow are implemented. The README already has the swipe-review GIF.
- The npm workflow builds, verifies and publishes current `main` using trusted publishing.
  See [RELEASING.md](RELEASING.md) for version allocation and rollout.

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

- Finish backup and migration integration, then move existing workspaces into the subject model.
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

## Decisions log
- 2026-11-28: Design update: no status dots, colorful content (user-set workspace colors, AI picks from a 12-hue palette), shared style vocabulary for lines/shapes, and much more motion, especially live build-up while the AI generates. The PNG mockups are outdated until Phase 22 regenerates them.
- 2026-11-26: Name "Mnemo", MIT license, local-first, shadcn/ui + lucide, Geist, zinc theme, subtle gamification, swipe review on phone.

## Open questions
- Check Anthropic/OpenAI terms on using a user's local CLI subscription from a third-party open-source app before the public release.
