# Sentence builder

Build with `pnpm --filter @mnemo/sentence_builder build`. Copy `mnemo.plugin.json` and
`dist/plugin.cjs` into a `sentence-builder` folder under `<dataRoot>/plugins`, preserving
the `dist/` subfolder. Restart Mnemo, then open **Plugin objects** in the canvas or library.
The plugin uses the existing [plugin API](../../docs/PLUGINS.md) and requests no permissions.

Tap or activate a tile to append it. Select a placed tile to move it earlier, move it later,
or return it to the bank. Desktop dragging can insert a tile before another one or move it
to the end. Check the sentence to see the result, model sentence and grammar note.

## Authoring

Use the plugin's `create` tool for word order or agreement practice. Put the canonical
tiles in sentence order and use the same visible text, capitalization and punctuation in
`sentence`. Give every tile a unique ID, even when words repeat. Put plausible wrong forms
in `distractors`. List each allowed alternative in `accepted` as a permutation of the
canonical IDs. Supply a concise explanation of the target rule in `grammarNote`.

Use `get` before editing and `update` with the existing object ID. Keep IDs for unchanged
tiles. The two example inputs show creation and adding a valid alternative order.
