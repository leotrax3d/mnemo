# Progressive cloze

Build the plugin with `pnpm --filter @mnemo/fade_text build`. Install its
manifest and `dist/plugin.cjs` under the Mnemo data folder using the
[plugin installation guide](../../docs/PLUGINS.md).
The plugin requests no filesystem or network access.

For a passage from a sheet or source, ask the agent to read the original content,
then supply a plain-text passage and several meaningful key terms to the plugin's
`create` tool. Each term must match the exact `text.slice(start, end)` using UTF-16
offsets. Offsets start at zero and the end is exclusive. Put the terms in the order
they should become hidden. Use at least four terms so each pass can add a new gap.
The tool returns lint feedback for too few terms or repeated answers.

Use `get` to inspect the current object before calling `update`. Keep IDs for
unchanged terms and recalculate their offsets if the passage moves. The examples
cover creation from a passage and replacement with an edited passage.

The four passes hide 25%, 50%, 75% and 100% of the terms, rounding up to a whole
gap. Grading accepts case, whitespace, Latin accent and trailing punctuation
variations. Each term also becomes a contextual FSRS item with the same ID.

This package uses the plugin's object view and local FSRS queue. Graded passes record per-term correct or incorrect outcomes. Global stats, daily
mix, dev gallery, skill routing and the central eval runner still need plugin integration.
