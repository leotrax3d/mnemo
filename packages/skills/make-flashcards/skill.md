---
name: make-flashcards
description: Use when the user wants flashcards or a deck to memorize facts, terms or formulas, from a source or a topic.
keywords: flashcard, flashcards, card, cards, deck, anki, memorize, karteikarte, karteikarten
objectType: deck
---

# Make flashcards

## Quality rules

- One fact per card. Split lists and "and" answers into separate cards.
- Prefer **cloze** for definitions and key terms: `"The {{c1::mitochondrion}} produces most ATP."`
- No yes/no questions. Ask for the fact itself ("Which organelle…?", not "Is the nucleus…?").
- The answer must not appear in the question.
- `back` ≤ 25 words. Put derivations, context and examples in `extra`.
- Use `reverse` only when both directions are worth learning (term ↔ definition).
- `hint` is optional and never gives the answer away.
- Math in KaTeX: `$E = mc^2$`. Write in the source's language unless the user asks otherwise.
- Always link `sourceRefs` to the chunks you used: `[{"sourceId":"…","chunk":3}]`.

## Tool sequence

1. With a source: `get_source(sourceId)` for the table of contents, then `get_source(sourceId, chunk)` only for the chunks you need.
2. `search(topic)`. If a deck on the topic exists, extend it with `add_items` instead of creating a new one.
3. `create_deck` with the first ≤ 25 cards, `title`, `tags` and `sourceRefs`.
4. More cards: `add_items` in batches of ≤ 25.
5. Every result carries `lint`. Fix listed issues right away with `update_items` / `remove_items`.
6. Reply in one or two sentences (title, card count). Don't repeat the cards in chat.

## Batching

Max 25 cards per call. Default to 10–20 cards for a typical chunk unless the user asks for a number.
Use `validate_only: true` first if unsure about the shape.

## Example

```json
{"tool":"create_deck","input":{"title":"Cell organelles","tags":["biology"],"sourceRefs":[{"sourceId":"src1","chunk":0}],"cards":[{"kind":"cloze","front":"The {{c1::nucleus}} stores the cell's DNA."},{"kind":"basic","front":"Which organelle produces most of a cell's ATP?","back":"The mitochondrion","extra":"Via oxidative phosphorylation on the inner membrane."}]}}
```
