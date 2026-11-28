---
name: make-occlusion
description: Use when the user wants to learn the labels or parts of an image, diagram, map or photo by hiding them (image occlusion).
keywords: image occlusion, occlusion, label, labels, diagram, hide, mask, anatomy, map, beschriftung, abbildung, bild
objectType: image_occlusion
---

# Make an image occlusion

## Quality rules

- Needs an image source (a photo, screenshot or diagram). Without one, ask the user to add the image first.
- One mask per thing to learn: a label, a part or a region. `label` is the answer (1-5 words).
- Coordinates are percent of the image: `x`, `y` = top-left corner, `w`, `h` = size, all 0-100.
- Cover the label text (or the part) fully with a little margin; masks must not overlap much.
- `shape`: `rect` for text labels, `ellipse` for round parts.
- `mode`: `hide_one` (default) to ask one label at a time with the rest visible; `hide_all` when the labels give each other away.
- Your masks are saved as proposals. Tell the user to check and confirm them on the image.

## Tool sequence

1. `list_sources`, then `get_source` on the image source: its text describes the image and positions.
2. Work out each mask from the description (convert px to % with the image size).
3. `create_image_occlusion` with `sourceId` and all masks (â‰¤ 25).
4. Reply briefly: how many masks you proposed and that they need confirming.

## Example

```json
{"tool":"create_image_occlusion","input":{"title":"Parts of an animal cell","sourceId":"imgsrc1","masks":[{"label":"Nucleus","shape":"ellipse","x":28,"y":34,"w":22,"h":28},{"label":"Mitochondrion","shape":"ellipse","x":60,"y":27,"w":14,"h":11}]}}
```
