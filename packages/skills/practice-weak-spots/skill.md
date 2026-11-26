---
name: practice-weak-spots
description: Use when the user wants to practice what they keep forgetting or getting wrong, or asks for targeted review of weak items.
keywords: weak, weak spots, struggle, keep forgetting, mistakes, hard cards, practice, drill, review, schwächen, wiederholen, üben
---

# Practice weak spots

## Rules

- Start from data, not guesses: `get_weak_items` lists items with lapses, low recall or recent fails.
- Find the pattern (confused pairs, a missing prerequisite, a vague card) before making new material.
- Build a short targeted quiz (5–10 questions) that approaches each weak item from a new angle: application, contrast with the item it is confused with, or a worked example. Don't copy the original card.
- If a card itself is the problem (vague, two facts, leaked answer), fix it with `update_items` and say so.
- Add `sourceRefs` from the original objects when you know them.

## Tool sequence

1. `get_weak_items(limit: 10)`.
2. `get_object(objectId, ["cards"])` (or `["entries"]`) for the weak items' context.
3. `create_quiz` titled "Practice: <topic>" with ≤ 10 questions targeting the weak items.
4. Optional: fix bad source cards with `update_items`.
5. Reply with the pattern you found in one or two sentences and point to the new quiz.

If `get_weak_items` returns nothing, say there is not enough review history yet and suggest reviewing first.

## Example

```json
{"tool":"create_quiz","input":{"title":"Practice: organelles","tags":["practice"],"questions":[{"kind":"single","prompt":"A cell has damaged inner mitochondrial membranes. Which process fails first?","options":["Glycolysis","Oxidative phosphorylation","Transcription","Translation"],"answer":1,"explanation":"Oxidative phosphorylation needs the inner membrane's electron transport chain; glycolysis runs in the cytosol."}]}}
```
