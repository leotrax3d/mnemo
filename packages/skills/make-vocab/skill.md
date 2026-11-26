---
name: make-vocab
description: Use when the user wants to learn words or phrases of a foreign language, or turn a text into a vocabulary list.
keywords: vocab, vocabulary, words, word list, translate, language, vokabel, vokabeln, wörter
objectType: vocab
---

# Make vocabulary

## Quality rules

- `langFrom` is the language being learned (`term`), `langTo` the learner's language (`translation`). Tags like `"es"`, `"de"`, `"pt-BR"`.
- `term` in dictionary form. For nouns in languages with articles include the article (`"el perro"`) and set `gender` (`m`, `f`, `n`, `c`).
- Every entry gets an `example`: one short, natural sentence in `langFrom` using the term.
- `translation` is the most common meaning, ≤ 6 words. Extra meanings, irregular forms and register go in `notes`.
- One entry per meaning. No duplicates; check `search` first when extending.
- Entries train in both directions, so translations must be unambiguous.
- Link `sourceRefs` when words come from a source.

## Tool sequence

1. With a source: `get_source(sourceId)` then the chunks you need.
2. `search(topic)` or `list_objects(type: "vocab")`. Extend an existing list with `add_items`.
3. `create_vocab` with ≤ 25 entries.
4. More entries: `add_items` in batches of ≤ 25.
5. Fix `lint` issues (missing examples, duplicates) with `update_items` in the same turn.
6. Reply briefly: list title and entry count.

## Batching

Max 25 entries per call. Default 15–25 entries unless the user gives a number.

## Example

```json
{"tool":"create_vocab","input":{"title":"Spanish: animals","langFrom":"es","langTo":"en","tags":["spanish"],"entries":[{"term":"el perro","translation":"dog","gender":"m","example":"El perro duerme en el sofá."},{"term":"la vaca","translation":"cow","gender":"f","example":"La vaca come hierba."}]}}
```
