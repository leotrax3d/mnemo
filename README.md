# mnemo

**A learning app for the AI agent you already have.**

Mnemo is an open-source, self-hosted learning harness. Drop in a PDF, a photo of your notes or a link, ask your agent for flashcards, a mind map or a study sheet, and Mnemo turns the result into real, persistent learning tools: flashcards with spaced repetition (FSRS), a vocabulary trainer, mind maps, study sheets, quizzes and step-by-step animations. You can edit them, review them on your phone and keep them as plain files on your own disk.

> **Status: pre-alpha.** The app shell exists; learning features are being built. Nothing here is ready for daily use yet. See [`docs/STATUS.md`](docs/STATUS.md).

## Bring your own agent

Mnemo does not ship a model, run a cloud or ask you for an account. It drives the agents you already have:

- **Claude Code**: your locally installed, already logged-in `claude` CLI
- **Codex**: your locally installed, already logged-in `codex` CLI
- **Ollama**: any local model with tool support
- **API keys** (optional): Anthropic or OpenAI keys you enter yourself, stored only on your machine

Mnemo never handles or proxies your subscription logins. The agent never draws UI either: it creates and edits compact, schema-validated learning objects through MCP tools, and Mnemo renders them. That keeps token use low and the interface consistent.

## Principles

- **Local-first.** Your data lives in a folder you choose, as readable JSON and Markdown files. Sync it with Syncthing or Nextcloud if you like.
- **No telemetry.** No analytics, no remote fonts, no calls to project servers.
- **Desktop and phone.** An installable PWA; review cards on your phone over your own VPN.

## Develop

Requirements: Node.js 22 or newer and pnpm (`npm i -g pnpm`, or `corepack enable` on Node versions that ship corepack).

```bash
pnpm install
pnpm dev      # server on 127.0.0.1:4321, web UI on http://127.0.0.1:5173
pnpm check    # typecheck + lint + format check + unit tests
pnpm e2e      # Playwright (run `pnpm --filter @mnemo/web exec playwright install chromium` once)
```

Layout:

```
apps/server      REST + WebSocket API, storage, agent sessions
apps/web         React PWA (desktop + phone)
packages/core    schemas, types, FSRS wrapper, shared utils
packages/mcp     mnemo-mcp stdio server
packages/providers  Claude Code / Codex / Ollama / API adapters
packages/ingest  PDF, image, web and YouTube extraction; imports
packages/export  Anki .apkg and PDF export
```

See [`CONTRIBUTING.md`](CONTRIBUTING.md), [`docs/DESIGN.md`](docs/DESIGN.md) and [`docs/INSTALL.md`](docs/INSTALL.md).

## License

[MIT](LICENSE)
