---
name: make-progressive-cloze
description: Use when the user wants to memorize a passage, definition or text word for word, with gaps that grow over several passes.
keywords: progressive cloze, fading text, fade out, memorize passage, learn by heart, word for word, auswendig lernen, lückentext
plugin: @mnemo/fade_text
---

# Progressive cloze

This learning mode is a plugin (`@mnemo/fade_text`). Its tools exist only when the user installed it. If `plugin_fade_text_create_5ae76502ca6b` is not in your tool list, say the mode needs the plugin (Settings → Plugins) and offer a core object instead.

## Quality rules

- Use a plain-text passage of 1–6 sentences. Quote the source; don't paraphrase what must be learned verbatim.
- Pick 4–12 key terms that carry meaning (names, numbers, technical words), never filler words.
- Each term must equal `text.slice(start, end)` with zero-based UTF-16 offsets, end exclusive. Terms may not overlap.
- List terms in the order they should start hiding: the most important first.
- Use short stable IDs (`light`, `sugar`) and keep them when the passage changes.

## Tool sequence

1. With a source: `get_source(sourceId)` and read the chunks you need first.
2. `plugin_fade_text_create_5ae76502ca6b` with the title and full data. The result has `{ id, count, lint }`.
3. If `lint` is not empty, fix it in the same turn with `plugin_fade_text_update_5ae76502ca6b` (same `id`, full data).
4. To edit later: `plugin_fade_text_get_5ae76502ca6b` first, then `plugin_fade_text_update_5ae76502ca6b` and keep unchanged IDs.
5. Reply briefly: title and number of key terms. Don't reveal answers in chat.

## Example

```json
{"tool":"plugin_fade_text_create_5ae76502ca6b","input":{"title":"Inside a leaf","text":"Chloroplasts use chlorophyll to capture sunlight. The leaf makes glucose and releases oxygen.","keyTerms":[{"id":"light","term":"sunlight","start":40,"end":48},{"id":"sugar","term":"glucose","start":65,"end":72},{"id":"pigment","term":"chlorophyll","start":17,"end":28},{"id":"gas","term":"oxygen","start":86,"end":92}]}}
```
