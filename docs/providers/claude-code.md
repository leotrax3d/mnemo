# Claude Code

Uses your Claude subscription (Pro/Max/Team) or a Console account through the official `claude` CLI on this computer.

## Set up

1. Install Node.js 22+, then Claude Code:
   ```bash
   npm install -g @anthropic-ai/claude-code
   ```
2. Log in once in a terminal and follow the browser prompt:
   ```bash
   claude auth login
   ```
3. Start Mnemo (or press **Check again** in Settings → Providers). Claude Code shows **Ready**. Make it the default with **Use by default** and pick a model (`sonnet` is a good balance; `haiku` is fastest and cheapest; `opus` is the most thorough).

## How Mnemo runs it

- One `claude -p` process per chat, with stream-JSON input/output, Mnemo's MCP server via `--mcp-config` (and `--strict-mcp-config`, so your other MCP servers stay out), tools limited to `mcp__mnemo__*`, `Read` and `Skill`, `--permission-mode dontAsk`, and the workspace folder as working directory. Follow-up messages resume the same session.
- Each workspace gets generated skills in `.claude/skills/` (how to make good flashcards, mind maps, …). Your own edits to those files are kept.
- **Stop** in the chat kills the process tree; the next message resumes the session.
- Idle processes are closed after 10 minutes.

## Troubleshooting

- **"Not set up" although `claude` works in your terminal:** Mnemo looks for `claude` on the `PATH` of the process that started Mnemo. Start Mnemo from the same terminal, or reinstall Claude Code globally.
- **"Not logged in":** run `claude auth login` again, then **Check again**.
- **Windows:** the npm `.cmd` shim is supported; no extra setup.
- Usage counts against your Claude plan's limits, like using Claude Code directly.
