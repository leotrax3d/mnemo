# Mnemo: AI learning harness

Mnemo is an open-source (MIT), self-hosted **chat interface built for learning**, the way Claude's app is built for general work. It runs on top of AI agents the user already has (Claude Code, Codex, Ollama, optional API keys).

**The core idea, in priority order:**
1. **A Claude-like chat is the center of the app.** You talk to a learning agent. The chat is on the left, and the canvas on the right shows what you're working on together.
2. **Much better visualization than a normal chat.** Instead of walls of text, the agent produces real, rich objects: mind maps, diagrams, flashcards, timelines, tables, animations. They render beautifully in the canvas.
3. **Learning together with the agent (co-learning).** Both the user and the agent edit the *same* objects. The user can move a mind-map node, rewrite a card, draw an arrow in a diagram, or select something and ask about it, and the agent sees those changes and that selection and responds to them. The agent's edits appear live and the user can correct them immediately. Every object is fully editable by hand, never read-only output.
4. **Organized by subject groups** the user creates freely (e.g. "Sciences" → "Biology" → chats, objects, sources and progress per subject).

Spaced repetition, review and the many learning modes are tools the agent and the user use *inside* this conversation. They are not a separate app next to the chat.

The AI never draws UI. It creates and edits **compact, schema-validated learning objects** through MCP tools, and Mnemo renders and edits them.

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
  structure.json              user-defined tree: groups → subjects (any names, any order; nested groups allowed)
  subjects/<slug>/
    subject.json              { id, groupId, name, color, icon, createdAt }
    sources/<id>/             original file + extracted.md + chunks.json
    objects/<id>.json         one learning object per file (pretty JSON, stable key order)
    chats/<sessionId>.jsonl   transcript (incl. references to objects created/edited in each turn)
    ops/<objectId>.jsonl      operation log per object (author: user | agent, timestamp, patch), used for co-learning, undo and history
```

There are **no predefined subjects or groups.** The user creates the whole structure (the setup wizard offers to create the first group and subject, but nothing is prefilled). A subject is the unit for chats, objects, sources, agent working directory and stats. In code, call the unit `subject` (not "workspace").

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
| `diagram` | `{ layout: free\|flow\|tree\|cycle\|layers, nodes[]: { id, label, note?, x?, y?, shape?, color?, icon? }, edges[]: { id, from, to, label?, style? }, groups[]?: { id, label, nodeIds[], color? } }`, the general-purpose visual: processes, cycles, structures, comparisons. User-editable on a canvas. |
| `animation` | `{ kind: steps\|timeline\|process, steps[]: { id, title, text, scene? } }`. `scene` is declarative: shapes, labels, arrows, positions, highlight |

Every object and visual sub-element (card, branch, node, shape, edge) accepts optional `color` (palette name from `packages/core/palette.ts`) and `style` (from `packages/core/styles.ts`, see docs/DESIGN.md "Color system" and "Visual styles"). The agent picks only from these sets and never sends hex values or CSS.

Deck cards and vocab entries are FSRS items, and vocab is trainable in both directions.

## MCP tools

Descriptions must be ≤ 40 words. Results stay compact (`{ ok, id, count }`) and never echo whole objects. Keep a script that reports total tool-definition tokens.

`list_objects`, `get_object(id, fields?)`, `create_deck`, `create_vocab`, `create_mindmap`, `create_diagram`, `create_sheet`, `create_quiz`, `create_animation`, `add_items`, `update_items`, `remove_items`, `update_mindmap_node`, `list_sources`, `get_source(sourceId, chunk?)`, `get_weak_items(limit)`, `search(query)`, plus the co-learning tools below.

## Co-learning (user and agent edit the same objects)

This is the core of Mnemo, so treat it as a first-class architecture concern, not a feature.

- **One edit path for both:** every change by the user (UI) or the agent (MCP) is an operation `{ objectId, author: "user"|"agent", turnId?, patch, ts }` applied by the same server function, written to `ops/<objectId>.jsonl` and broadcast over WebSocket. The UI shows agent edits live, item by item, as they stream.
- **The agent knows what the user did.** Before each agent turn, the server attaches a compact **context block** to the message:
  - `focus`: the object open in the canvas, and the user's current **selection** (node ids, card ids, text range, or a lasso of diagram elements)
  - `userChanges`: a short summary of the user's edits since the agent's last turn (e.g. "moved node 'ATP synthase' under 'Respiratory chain'; rewrote card c7 back; added edge glycolysis→pyruvate")
  This stays small (≤ ~300 tokens). Details are available via tools.
- **Co-learning MCP tools:** `get_focus()` (open object + selection), `get_user_changes(objectId, since?)` (ops by the user since the last agent turn), `comment_on(objectId, itemId, text)` (the agent leaves a short note pinned to an element, e.g. "this arrow should point the other way. Why?"), `highlight(objectId, itemIds[], color?)` (temporarily point at elements while explaining), `propose_changes(objectId, ops[])` (changes shown as a diff for the user to accept, see Phase 21).
- **Respect the user's work:** the agent must not silently overwrite items the user edited. Items carry `lastAuthor`. If the agent wants to change a user-authored item, it uses `propose_changes` or asks in chat. Skills teach this explicitly.
- **Selection-driven chat:** with something selected, the composer shows a chip ("3 nodes selected") and quick actions (Explain, Expand, Quiz me on this, Make cards, Simplify). These send an MCP prompt with the selection as argument.
- **Learning through editing:** the agent can deliberately hand work to the user ("Here's the skeleton of the diagram, connect the stages yourself"), then check the user's edits via `get_user_changes` and give feedback with `comment_on`/`highlight`. This is a core teaching pattern, so add skills for it.
- **Attribution in the UI:** a subtle "edited by you / by Mnemo" marker per item (on hover), and the history panel shows who changed what.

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

## Provider compliance (must hold for every release)

Based on Anthropic's "Legal and compliance" page for Claude Code. Re-check it before each release, because it changed several times in 2026. The same applies to OpenAI's terms for Codex.

- Mnemo **never** offers a Claude.ai/ChatGPT login, never reads, copies, stores or forwards OAuth/session tokens or credential files, and never calls the Anthropic API with subscription credentials.
- Mnemo uses the **unmodified, user-installed** `claude` / `codex` binary. It does not bundle, patch or wrap it, and does not disable or restrict any of its built-in sign-in methods. The user signs in through the CLI's own flow, in their own terminal.
- Mnemo doesn't pay for, resell or route usage. Each user uses their own subscription or API key, billed to them.
- Hosted/multi-user setups (Docker on a server shared by several people) must use **per-user API keys**, never one person's subscription. Document this clearly.
- Naming: plain-text "works with Claude Code / Codex" only. No Anthropic/OpenAI logos, no "Claude" in Mnemo's name, logo or feature names, nothing implying endorsement or partnership.
- The app and README state that programmatic use (`claude -p`) may count against a separate, capped usage pool of the user's plan, and that users are responsible for complying with their provider's terms.

## Security

- The server binds to `127.0.0.1` by default. LAN/VPN access is opt-in and protected by a password (argon2) or pairing token, with session cookies and CSRF protection.
- Agents run with cwd = workspace and restricted tools. Sources, web pages and transcripts are untrusted, and the system prompt says to treat them as data.
- Validate every MCP input and every REST body with Zod. Enforce path traversal guards on all file access.

## Working with two agents (Claude Code + Codex)

Claude Code and Codex both work on this repo, usually taking turns and sometimes in parallel. `CLAUDE.md` is the single shared spec, and `AGENTS.md` only points here. Never put rules into only one of the two files.

- **Start of every session:** `git pull` (if a remote exists), read `docs/STATUS.md`, run `pnpm check`. If it is red, fix that first or report it in "Needs you".
- **Claim work in STATUS.md before starting:** under "In progress", add `[claude]` or `[codex]`, the phase/task, the branch and the date. Never start a task another agent has claimed unless it is marked done or handed over.
- **One branch per task:** `claude/<phase>-<topic>` or `codex/<phase>-<topic>`. Merge to `main` only when `pnpm check` is green. Keep commits small with conventional commit messages, and add the trailer `Agent: claude` or `Agent: codex`.
- **Parallel work:** split by package or folder (e.g. one agent on `packages/mcp`, the other on `apps/web`). Shared contracts (Zod schemas in `packages/core`, MCP tool definitions, API routes) change on one branch at a time and get merged first. Note contract changes in STATUS.md under "Contract changes" so the other agent picks them up.
- **Hand-off at the end of every session:** update STATUS.md (Done / In progress / Next / Needs you), list open problems and the exact next step, and push. The other agent must be able to continue from STATUS.md alone, without the chat history.
- **Don't redo or restyle the other agent's work** unless it violates the spec or is broken. Then fix it and say why in the commit and in STATUS.md.
- **Tool-specific files:** `.claude/` is only for Claude Code and `.codex/` only for Codex. Neither agent edits the other's folder.
- **Same quality bar for both:** the Definition of done below applies to every change, whoever made it.

## How to work in this repo

- Plan first for anything over ~50 lines of change. Keep changes small and commit often with conventional commits.
- **Definition of done** for every task: typecheck + lint + tests pass, new logic has tests, UI states (empty, loading, error, filled) exist, the phone width (390 px) works, and `docs/STATUS.md` is updated.
- When a library or CLI API is uncertain, read the installed version's docs/types instead of guessing.
- Don't add dependencies without a reason noted in the commit message.
- Never introduce telemetry, analytics, remote fonts at runtime (self-host Geist), or calls to project-owned servers.
