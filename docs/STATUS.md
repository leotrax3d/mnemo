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

- Refocus audit and sequencing for the remaining prompts. See
  [implementation order](IMPLEMENTATION-ORDER.md) for dependencies and parallel slices.
- First parallel slices: Phase 21 backup engine and community files, and Phase 22 visual palette.

## Next
- Phase 0: scaffold
- Phase 2b (agent guidance: skills, MCP prompts/resources, lint, evals) comes right after the MCP server
- After v0.1 (Phase 7), Phase 8 (one-click install + setup wizard) has top priority, then Phases 9–14

## Roadmap overview
- 0–7: v0.1 (scaffold → release), 2b: agent guidance
- 8: one-click install + setup wizard (top priority after v0.1)
- 9–14: study plan/exam, Feynman + confusion, occlusion/timeline/math, command palette, plugins, sharing
- 15–20: learning modes: active recall, understanding, application, language, memory techniques, knowledge map + daily mix
- 21: hardening & community (usage limits, migrations, backups, undo, AI change review, performance, German UI, copyright-safe sharing, accessibility, community files, crash reports, name check, MVP scope)

Suggested MVP: Phases 0–4 + 2b + 8 + Phase 21 parts 2–5. Build that first, use it yourself, then prioritize from real use.

- 22: color, visual styles & motion (run right after Phase 4)
- 23: refocus: Claude-like learning chat, user-created subject groups, full editors, co-learning (run right after Phase 4, with 22)

## Decisions log
- 2026-11-28: Design update: no status dots, colorful content (user-set workspace colors, AI picks from a 12-hue palette), shared style vocabulary for lines/shapes, and much more motion, especially live build-up while the AI generates. The PNG mockups are outdated until Phase 22 regenerates them.
- 2026-11-26: Name "Mnemo", MIT license, local-first, shadcn/ui + lucide, Geist, zinc theme, subtle gamification, swipe review on phone.

## Open questions
- Check Anthropic/OpenAI terms on using a user's local CLI subscription from a third-party open-source app before the public release.
