---
name: make-concept-sort
description: Use when the user wants to practice classifying concepts into categories, groups or buckets, e.g. sorting organelles by function.
keywords: sort, sorting, categorize, categorise, classify, group into, buckets, which category, zuordnen, sortieren
plugin: @mnemo/sort_into
---

# Concept sorting

This learning mode is a plugin (`@mnemo/sort_into`). Its tools exist only when the user installed it. If `plugin_sort_into_create_814651b374e9` is not in your tool list, say the mode needs the plugin (Settings → Plugins) and offer a core object instead.

## Quality rules

- Use 2–5 categories with short, mutually exclusive labels.
- Use 4–16 items with distinct labels; every category gets at least one item.
- Each item has exactly one correct category and an `explanation` saying why (one sentence).
- Prefer items that are commonly confused between categories; avoid trick wording.
- Keep item and category IDs stable on updates so reviews survive.

## Tool sequence

1. With a source: `get_source(sourceId)` and read the chunks you need first.
2. `plugin_sort_into_create_814651b374e9` with the title and full data. The result has `{ id, count, lint }`.
3. If `lint` is not empty, fix it in the same turn with `plugin_sort_into_update_814651b374e9` (same `id`, full data).
4. To edit later: `plugin_sort_into_get_814651b374e9` first, then `plugin_sort_into_update_814651b374e9` and keep unchanged IDs.
5. Reply briefly: title and number of items. Don't reveal answers in chat.

## Example

```json
{"tool":"plugin_sort_into_create_814651b374e9","input":{"title":"Plant cell structures","categories":[{"id":"protect","label":"Protect and support"},{"id":"energy","label":"Transform energy"}],"items":[{"id":"wall","label":"Cell wall","categoryId":"protect","explanation":"The cell wall gives the plant cell its shape and resists swelling."},{"id":"chloro","label":"Chloroplast","categoryId":"energy","explanation":"Chloroplasts convert light energy into chemical energy."},{"id":"membrane","label":"Cell membrane","categoryId":"protect","explanation":"The membrane forms a selective boundary around the cell."},{"id":"mito","label":"Mitochondrion","categoryId":"energy","explanation":"Mitochondria convert the chemical energy in food into ATP."}]}}
```
