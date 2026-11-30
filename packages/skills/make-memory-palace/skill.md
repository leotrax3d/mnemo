---
name: make-memory-palace
description: Use when the user wants to memorize a sequence or list with the method of loci, anchoring facts to places along a familiar route.
keywords: memory palace, method of loci, loci, mind palace, gedächtnispalast, remember a list, memorize sequence, route
plugin: @mnemo/memory_palace
---

# Memory palace

This learning mode is a plugin (`@mnemo/memory_palace`). Its tools exist only when the user installed it. If `plugin_memory_palac_create_7c854d7c694c` is not in your tool list, say the mode needs the plugin (Settings → Plugins) and offer a core object instead.

## Quality rules

- Ask for familiar rooms and specific spots in walking order when the user hasn't given them.
- Give each locus a stable ID and a distinct `order` within its room; put one fact at each occupied locus.
- Keep `answer` short and list real alternatives (spellings, date formats) in `accepted`.
- `image`: one vivid, concrete scene that ties the fact to the location. Never put the answer in the locus name.
- Keep room, locus and item IDs when their meaning stays the same.

## Tool sequence

1. With a source: `get_source(sourceId)` and read the chunks you need first.
2. `plugin_memory_palac_create_7c854d7c694c` with the title and full data. The result has `{ id, count, lint }`.
3. If `lint` is not empty, fix it in the same turn with `plugin_memory_palac_update_7c854d7c694c` (same `id`, full data).
4. To edit later: `plugin_memory_palac_get_7c854d7c694c` first, then `plugin_memory_palac_update_7c854d7c694c` and keep unchanged IDs.
5. Reply briefly: title and number of placements. Don't reveal answers in chat.

## Example

```json
{"tool":"plugin_memory_palac_create_7c854d7c694c","input":{"title":"The first two planets","rooms":[{"id":"entry","name":"Entryway","loci":[{"id":"rack","name":"Coat rack","order":2},{"id":"mat","name":"Doormat","order":1}]}],"placements":[{"lociId":"rack","itemId":"venus","answer":"Venus","image":"A huge Venus flytrap twines around the coat rack and snaps at the sleeves."},{"lociId":"mat","itemId":"mercury","answer":"Mercury","image":"Silver droplets race across the doormat and dodge the muddy footprints."}]}}
```
