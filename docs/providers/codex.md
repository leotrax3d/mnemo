# Codex

Uses your ChatGPT plan (or an OpenAI account) through the official `codex` CLI on this computer.

> Codex support is implemented from the published app-server protocol but **hasn't been tested against a live Codex install yet** (see docs/STATUS.md). Reports welcome.

## Set up

1. Install Codex:
   ```bash
   npm install -g @openai/codex
   ```
2. Log in once in a terminal:
   ```bash
   codex login
   ```
3. Start Mnemo (or **Check again** in Settings → Providers) and choose Codex as default if you like.

## How Mnemo runs it

- `codex app-server` (JSON-RPC over stdio), one process per chat, with Mnemo's MCP server registered in the session config and the workspace folder as working directory.
- Each workspace gets a generated `AGENTS.md` with Mnemo's skills.
- Images (scans, photos) are passed as image inputs.

## Troubleshooting

- **"Not set up":** make sure `codex` is on the `PATH` of the terminal that starts Mnemo, and `codex login status` succeeds.
- Usage counts against your ChatGPT plan's limits.
