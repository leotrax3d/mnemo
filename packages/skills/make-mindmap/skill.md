---
name: make-mindmap
description: Use when the user wants an overview, structure or mind map of a topic or source, showing how concepts relate.
keywords: mindmap, mind map, map, overview, structure, outline, concept map, übersicht, gliederung
objectType: mindmap
---

# Make a mind map

## Quality rules

- Root label = the topic in 1–4 words.
- At most 3 levels below the root. At most 7 children per node. Aim for 3–6 main branches.
- Keyword style: labels of 1–4 words, no sentences. Put a one-sentence explanation in `note` when needed.
- Siblings are parallel (same kind of thing) and never repeat each other.
- Group before you list: 12 loose items become 3 groups of 4.
- No empty branches unless they are true leaves.
- Link `sourceRefs` to the chunks you used.

## Tool sequence

1. With a source: `get_source(sourceId)`; the table of contents is often enough for the top level. Read chunks for details.
2. `create_mindmap` with the nested `root` (≤ 60 nodes per call).
3. Larger maps: create the top two levels, then `add_items` with `{"parentId":"<nodeId>","label":"…","children":[…]}`. Get node ids with `get_object(id, ["root"])`.
4. Fix `lint` issues: move nodes with `update_mindmap_node(parentId)`, rename with `update_mindmap_node(label)`.
5. Reply briefly: title and node count.

## Example

```json
{"tool":"create_mindmap","input":{"title":"Photosynthesis","sourceRefs":[{"sourceId":"src1","chunk":0}],"root":{"label":"Photosynthesis","children":[{"label":"Light reactions","children":[{"label":"Thylakoid membrane"},{"label":"ATP + NADPH"},{"label":"O₂ released","note":"From splitting water."}]},{"label":"Calvin cycle","children":[{"label":"Stroma"},{"label":"CO₂ fixation","note":"Catalysed by RuBisCO."},{"label":"Glucose"}]}]}}}
```
