---
name: make-sentence-builder
description: Use when the user wants to practice word order, agreement or sentence structure by arranging word tiles into a sentence.
keywords: sentence builder, word order, build sentences, sentence structure, arrange words, word tiles, satzbau, wortstellung
plugin: @mnemo/sentence_builder
---

# Sentence builder

This learning mode is a plugin (`@mnemo/sentence_builder`). Its tools exist only when the user installed it. If `plugin_sentence_bui_create_6a176b0fd81d` is not in your tool list, say the mode needs the plugin (Settings → Plugins) and offer a core object instead.

## Quality rules

- One target sentence per activity. `tokens` are the canonical tiles in order; `sentence` uses the same text, capitalization and punctuation.
- Give every tile a unique ID, even when a word repeats (`the-first`, `the-second`).
- Add 1–3 plausible wrong forms as `distractors` (wrong agreement, case or tense).
- List each other correct order in `accepted` as a permutation of the canonical token IDs; otherwise leave it empty.
- `grammarNote`: one or two sentences explaining the target rule.

## Tool sequence

1. With a source: `get_source(sourceId)` and read the chunks you need first.
2. `plugin_sentence_bui_create_6a176b0fd81d` with the title and full data. The result has `{ id, count, lint }`.
3. If `lint` is not empty, fix it in the same turn with `plugin_sentence_bui_update_6a176b0fd81d` (same `id`, full data).
4. To edit later: `plugin_sentence_bui_get_6a176b0fd81d` first, then `plugin_sentence_bui_update_6a176b0fd81d` and keep unchanged IDs.
5. Reply briefly: title and number of tokens. Don't reveal answers in chat.

## Example

```json
{"tool":"plugin_sentence_bui_create_6a176b0fd81d","input":{"title":"English subject–verb agreement","sentence":"The cat sees the dog.","tokens":[{"id":"the-first","text":"The"},{"id":"cat","text":"cat"},{"id":"verb","text":"sees"},{"id":"the-second","text":"the"},{"id":"dog","text":"dog"},{"id":"period","text":"."}],"distractors":[{"id":"see","text":"see"}],"accepted":[],"grammarNote":"Place the subject before the verb and the object after it."}}
```
