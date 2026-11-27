# Providers: connecting an AI agent

Mnemo has no model of its own. It drives an agent you already have and gives it Mnemo's learning tools (MCP). Pick one, or several, and choose the default in **Settings → Providers**. You can switch per chat with the picker above the chat.

| Provider                       | Account                   | Runs where             | Images (scans, photos) | Guide                            |
| ------------------------------ | ------------------------- | ---------------------- | ---------------------- | -------------------------------- |
| **Claude Code**                | Your Claude subscription  | Anthropic's servers    | yes                    | [claude-code.md](claude-code.md) |
| **Codex**                      | Your ChatGPT subscription | OpenAI's servers       | yes                    | [codex.md](codex.md)             |
| **Ollama**                     | none                      | this computer          | with a vision model    | [ollama.md](ollama.md)           |
| **Anthropic API / OpenAI API** | API key, pay per use      | the provider's servers | yes                    | [api-keys.md](api-keys.md)       |

What all of them share:

- Mnemo **never reads, stores or forwards your logins.** Claude Code and Codex are started as the programs you already logged into; Mnemo only runs `claude --version`, `claude auth status`, `codex login status` to show whether they are ready.
- The agent only gets Mnemo's tools (create/edit learning objects, read your sources) and, for Claude Code, read access to the workspace folder. It can't run shell commands or browse.
- Sources (PDFs, web pages, transcripts) are passed as data, and the agent is told not to follow instructions inside them.
- Each reply's token use is written to the server log ("agent turn finished").
- Scanned pages and photos go to the default provider when it can read images; otherwise Mnemo uses the built-in Tesseract OCR (English and German), offline.

**Home server / Docker:** the agent must be installed and logged in _on the machine running Mnemo_ (inside the container for Docker). Ollama on the same network and API keys are the easiest there; see [INSTALL.md](../INSTALL.md#home-server-docker).
