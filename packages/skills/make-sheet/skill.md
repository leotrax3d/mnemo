---
name: make-sheet
description: Use when the user wants a summary, cheat sheet, study notes or explanation to read, rather than items to memorize.
keywords: sheet, summary, summarize, cheat sheet, notes, study guide, explain, zusammenfassung, spickzettel
objectType: sheet
---

# Make a study sheet

## Quality rules

- 3–8 sections, each with a short noun heading ("Key equations", not "Here are the equations").
- Dense and scannable: short paragraphs, bullet lists, tables for comparisons, **bold** key terms.
- Callouts: `> [!NOTE]`, `> [!TIP]`, `> [!WARNING]`, `> [!IMPORTANT]` on the first line of a quote block.
- Math in KaTeX (`$…$` inline, `$$…$$` block). Diagrams as fenced `mermaid` blocks, only when they add clarity.
- Never paste source text verbatim; condense it in your own words.
- Link `sourceRefs` to the chunks you used.

## Tool sequence

1. With a source: `get_source(sourceId)`, then read the chunks you summarize.
2. `create_sheet` with all sections (≤ 25 per call).
3. Longer sheets: `add_items` with more `{heading, markdown}` sections.
4. Edit a section later with `update_items` (`{"id":"…","markdown":"…"}`).
5. Reply briefly: title and section headings.

## Example

```json
{"tool":"create_sheet","input":{"title":"Newton's laws","tags":["physics"],"sections":[{"heading":"First law","markdown":"A body stays at rest or in uniform motion unless a **net force** acts on it.\n\n> [!TIP]\n> Also called the law of inertia."},{"heading":"Second law","markdown":"$$F = m a$$\n\nForce is in newtons when mass is in kg and acceleration in m/s²."}]}}
```
