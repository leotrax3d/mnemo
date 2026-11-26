---
name: make-quiz
description: Use when the user wants to test their understanding with questions, a quiz, an exam drill or practice test.
keywords: quiz, test, exam, questions, multiple choice, practice test, check understanding, prüfung, klausur, fragen
objectType: quiz
---

# Make a quiz

## Quality rules

- Test understanding and application, not just recall. Mix kinds: mostly `single`, some `multi` and `short`, few `truefalse`.
- `single`/`multi`: 3–5 options of similar length and style. Distractors are plausible misconceptions, never jokes. No "all of the above".
- The correct answer must not be guessable from the prompt wording.
- `answer`: `single` → option index (`0`), `multi` → index array (`[0, 2]`), `truefalse` → `true`/`false`, `short` → the expected text (1–5 words).
- `explanation` always: why the answer is right and, briefly, why a tempting option is wrong.
- Spread correct answers across positions.
- Link `sourceRefs` to the chunks you used.

## Tool sequence

1. With a source: `get_source(sourceId)` then the chunks you need.
2. `create_quiz` with ≤ 25 questions (default 8–12).
3. More: `add_items` in batches of ≤ 25.
4. Fix `lint` issues with `update_items` in the same turn.
5. Reply briefly: title and question count. Don't reveal answers in chat.

## Example

```json
{"tool":"create_quiz","input":{"title":"Cell biology check","questions":[{"kind":"single","prompt":"Which organelle carries out the Calvin cycle?","options":["Mitochondrion","Chloroplast","Ribosome","Nucleus"],"answer":1,"explanation":"The Calvin cycle runs in the chloroplast stroma; mitochondria do respiration."},{"kind":"short","prompt":"Which molecule carries amino acids to the ribosome?","answer":"tRNA","explanation":"Transfer RNA matches codons via its anticodon."}]}}
```
