# Mnemo roadmap

See [Status](STATUS.md) for current progress and [build prompts](../PROMPTS.md) for the detailed work.

## MVP

The MVP covers the scaffold, storage and schemas, MCP tools and agent guidance, provider chat, core renderers, and the installer and setup wizard. Before calling it ready for regular use, add versioned data migrations, backups, edit history and undo, and review of substantial agent changes. This corresponds to phases 0–4, 2b, 8 and 21 parts 2–5.

## Product direction

- Put chat at the center, with user-created subject groups and a canvas for the objects the user and agent edit together.
- Give learning objects a shared color and style vocabulary, and show work as it arrives in the canvas. Keep reduced-motion behavior available.
- Let users share objects locally, with control over which sources are included.
- Expand active recall, understanding, application, language, and memory practice, then connect them to a knowledge map and a daily practice session.
- Improve cost visibility, performance, German translation, accessibility, local diagnostics, and community maintenance.

The plugin API is available in the current codebase. The timeline plugin shows how a new object, its tools, and its renderer can ship together. [Plugin guide](PLUGINS.md)

Day-to-day use should guide priorities after the MVP. The maintainer should complete the [name check](NAMING.md) and the [legal checklist](LEGAL.md) before a public release.
