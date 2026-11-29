# Concept sorting

Build with `pnpm --filter @mnemo/sort_into build` and install the manifest and
`dist/plugin.cjs` using the [plugin guide](../../docs/PLUGINS.md). Concept
sorting requests no filesystem or network permission.

Use the `create` tool to supply named categories, distinct concept labels, and
an explanation for each item's category. The examples show creating an activity
from cell notes and adding a category without changing existing IDs.

Use a mouse to drag items into categories. On touch screens or with a keyboard,
select an item and choose its destination. After all items are placed, check the
answer and read the explanation for each concept. The plugin also offers per-item
FSRS review.

The current plugin host supports desktop drag and tap or keyboard assignment.
Graded attempts record per-item correct or incorrect outcomes. Touch drag, Phase 10
confusion reports, global stats, daily mix, skill routing, central evals and gallery
discovery need shared host integration.
