# Evals

Measure whether real agents use Mnemo's tools correctly and produce good learning content:
tool choice, errors and retries, item counts, lint score and tokens, per provider and model.
Run them after any change to tools, skills or prompts and compare with the baseline report.

They need a real, logged-in agent, so they are **not part of CI**.

```sh
pnpm evals --provider claude-code                 # all cases, default model
pnpm evals --provider claude-code --model sonnet  # another model
pnpm evals --provider ollama:qwen3:8b             # Mnemo's own tool loop against Ollama
pnpm evals --provider claude-code --case vocab    # only cases whose id contains "vocab"
pnpm evals --provider claude-code --baseline      # also overwrite reports/baseline-claude-code.*
```

Options: `--concurrency 3`, `--timeout 420` (seconds per case), `--ollama-host http://127.0.0.1:11434`.
`--provider codex` detects the CLI but isn't implemented until the providers phase has checked
the installed `codex app-server` protocol.

## How a case runs

1. Fresh temp data root and an in-process Mnemo server (writes `api.json`).
2. A workspace is created through the API, which generates `.claude/skills/` and `AGENTS.md`.
3. The fixture (`fixtures/*.md`) is imported as a source; `setup` objects (fixed ids) and
   `reviews` (grades, for weak-item cases) are added.
4. The prompt is sent. `prompt` is free text as a user would type it; `mcpPrompt` is a UI action,
   rendered through the MCP prompt of that name. `{{source}}` becomes the source id.
5. The agent works through `mnemo-mcp`. Claude Code runs exactly like a Mnemo session:
   `-p --output-format stream-json --mcp-config … --strict-mcp-config --setting-sources project
--tools Read,Skill --allowedTools mcp__mnemo__* Read Skill --permission-mode dontAsk`.
6. Checks run against the resulting workspace (see `src/case.ts` for every field):
   `requiredTools`, `forbiddenTools`, `creates` (type + item range), `maxNewObjects`, `edits`,
   `unchanged`, `minKinds`, `fieldRate`, `objectFields`, `mindmap`, `citesSource`, `minLint`,
   `maxToolErrors`, `maxTokens` (input + cache writes + output) and `replyIncludes`.

## Reports

`reports/<date>-<provider>-<model>.md` plus a `.json` sidecar. With `--baseline` the run is also
written to `reports/baseline-<provider>.*`; later runs show deltas against it (pass count, errors,
retries, lint, tokens).

## Adding a case

Every object type and skill needs at least two cases. Copy a file in `cases/`, keep ids
kebab-case, and prefer checks on outcomes (counts, lint, structure) over exact wording.

### Learning-mode plugin cases

Cases for plugin skills list the reference packages to install in `plugins` (for example
`["fade-text-plugin"]`) and check the result with `expect.pluginCreates`
(`{ plugin, items, min, max }`, where `items` is the array field in the object data).
Build the plugins first: `pnpm -r --filter "./packages/*-plugin" build`. The eval copies
`mnemo.plugin.json` and `dist/plugin.cjs` into the temporary data root, as a user would.
