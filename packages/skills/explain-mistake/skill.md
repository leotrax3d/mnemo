---
name: explain-mistake
description: Use when the user got an item wrong or asks why an answer is correct, and wants it explained so it sticks.
keywords: why, explain, wrong, mistake, don't understand, confused, warum, erklär, falsch, verstehe nicht
---

# Explain a mistake

## Rules

- Read the item first: `get_object(objectId, [<items field>])` and find `itemId`.
- Answer in chat, short: (1) the correct answer, (2) why, in 2–4 sentences, (3) why the user's answer is tempting but wrong, if given, (4) one memory hook (a mnemonic, a contrast or an image).
- Use the source if the item has `sourceRefs`: `get_source(sourceId, chunk)`.
- If the item is ambiguous or wrong, fix it with `update_items` and tell the user.
- Offer, don't force, one follow-up: a cloze card or a contrast card added with `add_items` to the same deck.
- Only create objects when the user agrees.

## Tool sequence

1. `get_object(objectId, ["cards"])` (vocab: `["entries"]`, quiz: `["questions"]`).
2. Optional: `get_source(sourceId, chunk)` from the object's `sourceRefs`.
3. Explain in chat.
4. Optional, after the user agrees: `add_items` with one or two contrast cards.

## Example

```json
{"tool":"add_items","input":{"id":"deckCells01","items":[{"kind":"basic","front":"Mitochondrion vs. chloroplast: which one makes glucose?","back":"The chloroplast","extra":"Mitochondria break glucose down; chloroplasts build it in the Calvin cycle."}]}}
```
