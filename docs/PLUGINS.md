# Mnemo plugins

Mnemo Plugin API **1.0.0** lets a plugin own one learning object type. The manifest name is
the type identifier. Plugins can provide a Zod schema, MCP tools, a React renderer, a review
adapter and text exporters.

## Install the timeline plugin

From a Mnemo repository checkout, run:

```sh
pnpm --filter @mnemo/timeline build
```

Create a folder named `timeline` in `<dataRoot>/plugins`. Copy
`packages/timeline-plugin/mnemo.plugin.json` and
`packages/timeline-plugin/dist/plugin.cjs` into it, keeping the `dist/` subfolder. The
data folder is shown in Mnemo’s diagnostics.

Restart Mnemo. **Settings → Plugins** shows the installed version. The timeline needs no
additional permissions. In a workspace, ask your agent to create a timeline with the plugin’s
MCP tools. For example, ask it to create a timeline called *Early aviation* using these events:

```json
{
  "title": "Early aviation",
  "events": [
    { "id": "wright", "date": "1903-12-17", "title": "First powered flight" },
    { "id": "jet", "date": "1939-08", "title": "First jet flight", "note": "Heinkel He 178" }
  ]
}
```

Open **Plugin objects** in the desktop canvas or mobile library and select the timeline.
Browse the horizontal timeline, drag or move events into chronological order, or enter a
date in the precision recorded for the event. Dates accept `YYYY`, `YYYY-MM` and
`YYYY-MM-DD`. Events with identical dates can appear in either order. The timeline also
offers due review items and a JSON download.

Remove the installed folder and restart to uninstall. Mnemo hides the plugin’s tools and
objects. Its objects and FSRS progress remain in `<dataRoot>/mnemo.db` and become available
again when a compatible plugin with the same name is reinstalled.

## Package layout and discovery

```text
<dataRoot>/plugins/
  my-plugin/
    mnemo.plugin.json
    dist/plugin.cjs
  node_modules/
    @publisher/my-other-plugin/
      mnemo.plugin.json
      dist/plugin.cjs
```

Mnemo checks direct folders and npm packages in `plugins/node_modules`, including scopes.
To install a packed npm plugin, initialize an npm project in the plugins directory and run
`npm install --ignore-scripts /absolute/path/to/plugin.tgz` there. Use the same command
with an npm package name for a published package. Restart Mnemo after installation,
replacement or removal. Keep the package name and manifest name aligned.

The manifest uses an exact API version. This implementation accepts `"mnemoApi": "1.0.0"`.
An incompatible version appears in Settings with an error. Use the plugin’s own `version`
for releases. Keep object schemas compatible with data written by earlier releases of the
same plugin.

```json
{
  "name": "my-plugin",
  "version": "1.0.0",
  "mnemoApi": "1.0.0",
  "permissions": []
}
```

## Create a plugin

Run the scaffolder from this checkout, using an absolute path if the destination is outside
the repository:

```sh
node packages/create-mnemo-plugin/index.mjs my-plugin
cd my-plugin
npm install
npm run typecheck
npm run build
```

The `create-mnemo-plugin` package also provides a CLI when packed and installed. The
template includes the typed API and an example plugin. Publish or copy the manifest and
the self-contained CommonJS bundle in `dist/plugin.cjs`. The bundle exports the plugin
definition as its default export. Bundle Zod and any other pure-JavaScript dependencies.
Check that your dependencies can run without Node or browser globals.

- `schema` validates the object’s `data` when a tool calls `api.storage.save`. The host
  generates the UUID for a new object. Pass an existing ID to replace it. Keep item IDs stable
  across edits to preserve review progress.
- `tools` maps local names to `{ description, input, run }`. The input is a Zod object
  schema convertible to JSON Schema. Mnemo adds a namespace to tool names and advertises them
  via MCP tool discovery. Reconnect an MCP client if it caches its tool list.
- `run(input, api)` can read or write objects belonging to this plugin in the current
  workspace. `api.storage` provides `list`, `get`, `save` and `remove`. Storage writes
  commit together after a successful tool call. Concurrent writes can produce a conflict that
  the caller can retry. `api.events.emit(name, data)` publishes a plugin-scoped WebSocket event
  after the tool completes. `objects_changed` is emitted automatically with the changed IDs.
- `renderer({ object, state, createElement })` returns a tree using the supported React
  element subset in `src/api.ts`. The UI imports the server’s renderer module dynamically.
  The host turns the tree into React elements. Use button `action` values and named inputs
  for interaction. `action({ object, state, action, fields })` returns the next JSON state.
  Use `dragIndex` and `dropAction` for reorder interactions. The host supplies the source
  index as `fields.from`. Rendering and actions receive object data and transient view state.
- `review(object)` optionally returns `{ id, prompt, answer }` items. Mnemo schedules these
  with FSRS. The due queue is available from the plugin object’s review panel.
- `exporters` optionally maps file extensions such as `json` or `txt` to functions that
  return downloadable text.

### Recording learning attempts

Inside an action, call `recordAttempt?.({ items: [{ id, correct }] })` once after
grading. Item IDs must be stable and unique. The host accepts up to 128 outcomes
per attempt. It stores IDs, correctness and totals locally after the renderer
succeeds. Raw answers and client action state stay out of attempt storage.

Custom clients should attach a new UUID as `requestId` on each graded action
request, and reuse the UUID if retrying that request. The built-in renderer does
this automatically. Reusing a UUID with a different outcome produces a conflict.
Workspace attempt history is available at
`GET /api/workspaces/:wsId/plugins/attempts?limit=50`.

## Capability permissions

Plugin JavaScript runs in a fresh QuickJS runtime with memory and time limits. Plugin code
gets only the capability methods that Mnemo provides. The renderer module is host-owned,
and plugin view trees allow only selected tags and properties.

Plugins declaring capabilities start pending. Approve or deny them in **Settings → Plugins**
on the machine running Mnemo. Revocation disables the plugin immediately. A changed manifest
or bundle needs fresh approval, even if the plugin version stays the same.

- `filesystem` enables `api.files.readText(relativePath)` in tools for bounded text reads
  inside the installed plugin folder. The host resolves symlinks before enforcing the boundary.
- `network` enables `await api.network.fetchText(httpsUrl)` in tools. The host issues a
  bounded HTTPS GET without redirects or credentials. Approval lets the plugin contact hosts
  reachable by the server, including private hosts.

A backup of the data folder must include `mnemo.db` to retain plugin objects, review
progress and approvals. Core search, exam simulation and global review queues cover core
object types. Plugin objects are accessed from their workspace library and their own MCP tools.
