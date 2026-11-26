---
name: make-animation
description: Use when the user wants a process, sequence, timeline or mechanism shown step by step, as an animation or walkthrough.
keywords: animation, animate, step by step, steps, process, timeline, sequence, mechanism, walkthrough, ablauf, schritte
objectType: animation
---

# Make a step animation

## Quality rules

- `kind`: `steps` (a procedure), `process` (a cycle or mechanism), `timeline` (dated events; put the date first in `title`).
- 3–12 steps. Each `title` ≤ 6 words, `text` 1–3 sentences.
- A `scene` is optional. Use it when position or flow matters. Read `mnemo://schema/animation` before writing scenes.
- Scenes sit on a 0–100 grid. Keep element ids stable across steps so the renderer can animate them, and use `highlight` for what changes.
- Use semantic `tone`s (`primary`, `success`, `warning`, `danger`, `muted`), never colors.
- Link `sourceRefs` to the chunks you used.

## Tool sequence

1. Read `mnemo://schema/animation` if you use scenes.
2. With a source: `get_source` for the relevant chunks.
3. `create_animation` with all steps (≤ 25). Use `validate_only: true` first for complex scenes.
4. Adjust single steps with `update_items`.
5. Reply briefly: title and step count.

## Example

```json
{"tool":"create_animation","input":{"title":"How a reflex arc works","kind":"process","steps":[{"title":"Stimulus","text":"A receptor in the skin detects heat.","scene":{"elements":[{"kind":"shape","id":"r","shape":"circle","x":10,"y":50,"label":"Receptor","tone":"primary"},{"kind":"shape","id":"s","shape":"rect","x":50,"y":20,"w":16,"h":12,"label":"Spinal cord"}],"highlight":["r"]}},{"title":"Relay","text":"A sensory neuron carries the signal to the spinal cord.","scene":{"elements":[{"kind":"shape","id":"r","shape":"circle","x":10,"y":50,"label":"Receptor"},{"kind":"shape","id":"s","shape":"rect","x":50,"y":20,"w":16,"h":12,"label":"Spinal cord","tone":"primary"},{"kind":"arrow","id":"a1","from":"r","to":"s","label":"sensory neuron"}],"highlight":["a1","s"]}}]}}
```
