---
name: edit-object
description: Use when the user asks to change, fix, extend, shorten, reorder, retitle or clean up an existing deck, list, map, sheet, quiz or animation.
keywords: edit, change, fix, update, rename, remove, delete, add more, improve, shorten, rewrite, ändern, bearbeiten, korrigieren
---

# Edit an object

## Rules

- Edit incrementally by id. Never recreate an object to change a few items.
- Read only what you need: `get_object(id, ["cards"])` instead of the whole object when it's large.
- If `update_items`, `remove_items`, `add_items` or `update_mindmap_node` returns `"status":"pending"`, the change waits for the user's approval in Object History. Say so in one line and do not retry it or work around it with another tool. Items and nodes the user edited last, removals and big batches always go through this review.
- The user may accept only some items. A later message can carry `userChanges` with "user accepted/rejected your … proposal". Take that as the user's decision: build on the accepted parts and don't re-propose rejected ones unless asked.
- Send only changed fields in `update_items`: `{"id":"c3","back":"…"}`.
- Keep the object's language, style and tags unless the user asks to change them.
- Title, tags and sourceRefs change with `update_object`.
- Mind maps: rename or move nodes with `update_mindmap_node`; add nodes with `add_items` (`parentId`); removing a node removes its subtree.
- Don't delete whole objects; ask the user to do that in the app.

## Tool sequence

1. Find the object: the user's reference, `list_objects`, or `search`.
2. `get_object(id, fields)` to see current items and their ids.
3. Apply changes with `update_items` / `add_items` / `remove_items` (≤ 25 items per call).
4. Check the returned `lint`, or call `lint_object(id)` after removals, and fix new issues.
5. Reply with what changed in one sentence (e.g. "Shortened 4 backs, removed 2 duplicates").

## Example

```json
{"tool":"update_items","input":{"id":"deckCells01","items":[{"id":"c1","back":"The mitochondrion","extra":"Oxidative phosphorylation on the inner membrane."}]}}
```
