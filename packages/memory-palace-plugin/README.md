# Memory palace

Build with `pnpm --filter @mnemo/memory_palace build`. Copy `mnemo.plugin.json` and
`dist/plugin.cjs` to a `memory-palace` folder under `<dataRoot>/plugins`, preserving
the `dist/` subfolder. Restart Mnemo and open **Plugin objects** in the canvas or library.
The plugin uses the [plugin API](../../docs/PLUGINS.md) and requests no permissions.

## Practice

The walk follows the room list and visits each occupied locus in ascending order within
its room. Type what belongs at the current locus and check it, or reveal the memory
image and answer. Revealing counts as a missed recall. The host records the item ID
and outcome. The separate **Review** action schedules the same placements as FSRS items.

## Authoring skill

Use the memory palace when the learner wants to anchor facts in a familiar space or
memorize a sequence. Ask for familiar rooms and specific locations in their walking
order. Use `get` before changing an existing palace. Keep the IDs of rooms, loci, and
items when their meaning stays the same.

Use `create` to save the ordered room list and placements. Give each locus a stable
ID and a distinct order within its room, and place one fact at each occupied locus.
Use a short answer and list legitimate alternatives in `accepted`. Matching ignores
capitalization and spacing and handles canonically equivalent Unicode. Add explicit
variants for different spellings or date formats. Describe one vivid image that ties
the fact to the location. Keep the answer out of the location name.

Use `update` with the existing object ID and the full palace data. Check the lint
findings for repeated answer variants or locus names that give away answers. The
examples cover creating an ordered route and updating a route with alternate date
formats and an unoccupied locus.

Each palace stores its own rooms and the text of its answers. A shared room picker
and links to items in other learning objects remain part of the wider Phase 19 work.
