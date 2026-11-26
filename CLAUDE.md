# Mnemo: AI learning harness

Mnemo is an open-source (MIT), self-hosted learning app that puts a purpose-built learning UI on top of AI agents the user already has: Claude Code, Codex and Ollama, with optional API keys. The AI never draws UI. It creates and edits **compact, schema-validated learning objects** through MCP tools. Mnemo renders them as persistent, editable learning tools: flashcards with spaced repetition, vocabulary trainer, mind maps, study sheets, quizzes and step animations.

Read `docs/DESIGN.md` before touching any UI. Read `docs/STATUS.md` at the start of every session to see what is done, and update it at the end.

## Non-negotiable principles

1. **Local-first, self-hosted.** There is no project-operated cloud, no telemetry and no account system. Data lives in a user-chosen folder.
2. **Bring your own agent.** Mnemo never handles, stores or proxies Anthropic/OpenAI subscription logins. It spawns the user's **locally installed, already logged-in** `claude` / `codex` CLIs. API keys are optional, entered by the user and stored locally only. Ollama needs no account.
3. **Token-efficient.** The model sends structured JSON through MCP tools and never sends HTML/SVG. Edits are incremental by ID. Tool descriptions are short. Large sources are extracted and chunked first, and the model pulls chunks on demand.
4. **The renderer owns the looks.** Each object type has one Zod schema and one renderer. Invalid tool input returns a one-line, fixable error.
5. **shadcn/ui + lucide-react only.** See `docs/DESIGN.md`. No other component or icon libraries.
6. **English** for UI, code and docs. UI strings go through a minimal i18n layer so translations can be added later.

## Tech stack

- pnpm workspaces monorepo, Node 22 LTS, TypeScript strict (no `any`), ESM.
- Server: Fastify, `@fastify/websocket`, better-sqlite3 (WAL), chokidar, Zod.
- Web: React 19 + Vite + Tailwind v4 + shadcn/ui + lucide-react + TanStack Query + Zustand (UI state only) + Framer Motion. Installable PWA (vite-plugin-pwa).
- Learning: ts-fsrs. Mind maps: @xyflow/react + elkjs. Math: KaTeX. Diagrams in sheets: mermaid.
- MCP: official `@modelcontextprotocol/sdk` (stdio).
- Tests: Vitest (unit), Playwright (E2E). Lint: ESLint flat config + Prettier.

```
apps/
  server/      REST + WebSocket API, storage, agent sessions, ingest jobs
  web/         React PWA (desktop + phone)
packages/
  core/        Zod schemas, types, FSRS wrapper, shared utils
  mcp/         mnemo-mcp stdio server exposing learning tools, prompts, resources
  skills/      agent skills (source of truth) + generators for Claude Code / Codex / Ollama
  providers/   AgentProvider adapters
  ingest/      PDF / image / web / YouTube extraction, Anki/Notion/OneNote import
  export/      Anki .apkg + PDF export
docs/          DESIGN.md, STATUS.md, ARCHITECTURE.md, user docs
```

## Providers

```ts
interface AgentProvider {
  id: "claude-code" | "codex" | "ollama" | "anthropic-api" | "openai-api";
  detect(): Promise<{ available: boolean; version?: string; note?: string }>;
  capabilities: { vision: boolean; tools: boolean; resume: boolean };
  startSession(opts: {
    workspaceDir: string;
    mcpConfigPath: string;
    systemPrompt: string;
    model?: string;
    resumeId?: string;
  }): Promise<AgentSession>;
}
interface AgentSession {
  id: string;
  send(msg: { text: string; attachments?: string[] }): AsyncIterable<AgentEvent>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}
type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; ok: boolean; summary: string }
  | { type: "done"; usage?: { input: number; output: number } }
  | { type: "error"; message: string };
```

- `claude-code`: spawn `claude -p` with stream-json input/output, `--mcp-config`, `--allowedTools` restricted to `mcp__mnemo__*` plus Read, and `--resume` for sessions. **Check `claude --help` of the installed version before coding. Never guess flags.**
- `codex`: `codex app-server` (JSON-RPC over stdio). Check its current protocol docs/`--help` first, and register mnemo-mcp in the session config.
- `ollama`, `anthropic-api`, `openai-api`: Mnemo runs the tool loop itself and calls MCP tools in-process. Warn if the chosen Ollama model lacks tool support.
- Spawn processes cross-platform (Windows first-class: `.cmd` shims, quoting, `windowsHide`). Kill the process tree on interrupt.

## Data on disk

```
<dataRoot>/
  mnemo.db                    review log, FSRS state, stats, FTS5 index, session index
  workspaces/<slug>/
    workspace.json            { id, name, color, createdAt }
    sources/<id>/             original file + extracted.md + chunks.json
    objects/<id>.json         one learning object per file (pretty JSON, stable key order)
    chats/<sessionId>.jsonl   transcript
```

Files are the source of truth for content. The DB can be rebuilt from files, except review history. Watch files for external edits (Syncthing/Nextcloud sync, manual edits) and push changes to the UI. Write files atomically (temp + rename).

## Learning objects

Common fields: `{ id, type, title, tags[], sourceRefs[], createdAt, updatedAt }`. IDs are short (nanoid 10).

| type | content |
|---|---|
| `deck` | `cards[]: { id, kind: basic\|reverse\|cloze, front, back, hint?, extra? }`, Markdown + KaTeX |
| `vocab` | `{ langFrom, langTo, entries[]: { id, term, translation, example?, gender?, notes? } }` |
| `mindmap` | `{ root: { id, label, note?, children[] } }` |
| `sheet` | `{ sections[]: { id, heading, markdown } }`, Markdown with callouts, KaTeX, mermaid |
| `quiz` | `questions[]: { id, kind: single\|multi\|truefalse\|short, prompt, options?, answer, explanation }` |
| `animation` | `{ kind: steps\|timeline\|process, steps[]: { id, title, text, scene? } }`. `scene` is declarative: shapes, labels, arrows, positions, highlight |

Deck cards and vocab entries are FSRS items, and vocab is trainable in both directions.

## MCP tools

Descriptions must be ≤ 40 words. Results stay compact (`{ ok, id, count }`) and never echo whole objects. Keep a script that reports total tool-definition tokens.

`list_objects`, `get_object(id, fields?)`, `create_deck`, `create_vocab`, `create_mindmap`, `create_sheet`, `create_quiz`, `create_animation`, `add_items`, `update_items`, `remove_items`, `update_mindmap_node`, `list_sources`, `get_source(sourceId, chunk?)`, `get_weak_items(limit)`, `search(query)`.

## Agent guidance (skills, prompts, resources)

Tool quality depends on the agent knowing *when* and *how* to call tools without bloating every request.

- **Single source:** `packages/skills/<name>/skill.md` + `examples/*.json`. Never hand-edit generated outputs.
- **Generated per provider:** Claude Code gets `.claude/skills/*/SKILL.md` in the workspace, Codex gets `AGENTS.md`, and Ollama/API get a prompt bundle where only the matching skill is injected per request.
- **MCP prompts** for every standard action. UI buttons and chips trigger these, not free text.
- **MCP resources** (`mnemo://schema/<type>`, `mnemo://guide/<skill>`, `mnemo://workspace/summary`) hold the detail, and tool descriptions stay short and point to them.
- **Hardened tools:** flat schemas, enums, ≤ 25 items per call, `validate_only`, errors with a tiny example of the expected shape.
- **`lint_object`** runs after every create/add and returns ≤ 5 findings so the agent self-corrects in the same turn.
- **Evals** in `/evals` measure tool correctness, retries, tokens and lint score per provider/model. Run them after any change to tools or skills and compare against the baseline report.
- Every new object type (core or plugin) must ship a skill, gold examples, lint rules and at least two eval cases.

## Security

- The server binds to `127.0.0.1` by default. LAN/VPN access is opt-in and protected by a password (argon2) or pairing token, with session cookies and CSRF protection.
- Agents run with cwd = workspace and restricted tools. Sources, web pages and transcripts are untrusted, and the system prompt says to treat them as data.
- Validate every MCP input and every REST body with Zod. Enforce path traversal guards on all file access.

## How to work in this repo

- Plan first for anything over ~50 lines of change. Keep changes small and commit often with conventional commits.
- **Definition of done** for every task: typecheck + lint + tests pass, new logic has tests, UI states (empty, loading, error, filled) exist, the phone width (390 px) works, and `docs/STATUS.md` is updated.
- When a library or CLI API is uncertain, read the installed version's docs/types instead of guessing.
- Don't add dependencies without a reason noted in the commit message.
- Never introduce telemetry, analytics, remote fonts at runtime (self-host Geist), or calls to project-owned servers.
