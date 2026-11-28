---
name: make-math
description: Use when the user wants to practise calculations with new numbers each time (word problems, formulas, unit conversions).
keywords: math, maths, calculate, calculation, exercise, formula, word problem, practice problems, arithmetic, physics, rechnen, aufgaben, formel
objectType: math_generator
---

# Make a math generator

## Quality rules

- Write templates, never solved problems: `text` has `{var}` placeholders, `vars` gives `[min, max, step]` per variable, `answer` is the formula.
- Mnemo draws the numbers and computes the answer. Never compute an answer yourself or put a result in the text.
- Pick ranges that give sensible numbers (no negative lengths, no division by zero). Use `decimals` when answers are not whole.
- Set `unit` when the answer has one; the learner may type it.
- One skill per template; 3-8 templates per generator. Add a short `explanation` with the formula.
- Formulas: + - * / ^ mod, parentheses, pi, e, sqrt, abs, round, floor, ceil, min, max, sin, cos, tan, log, exp, pow.

## Tool sequence

1. With a source: `get_source` for the formulas.
2. `create_math_generator` with all templates. Use `validate_only: true` if unsure about a formula.
3. Reply briefly: title and what is practised.

## Example

```json
{"tool":"create_math_generator","input":{"title":"Speed, distance, time","templates":[{"text":"A car travels {d} km in {t} h. What is its average speed?","vars":{"d":[20,200,5],"t":[1,5,0.5]},"answer":"d/t","unit":"km/h","decimals":1,"explanation":"$v = d / t$"}]}}
```
