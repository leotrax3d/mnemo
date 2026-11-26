# Installing Mnemo (target experience for v0.1)

## Requirements
- Node.js 22 LTS or newer
- At least one AI backend:
  - **Claude Code**: `npm i -g @anthropic-ai/claude-code`, then run `claude` once and log in
  - **Codex**: `npm i -g @openai/codex`, then run `codex` once and log in
  - **Ollama**: install from ollama.com, then `ollama pull <a tool-capable model>`
  - or an Anthropic/OpenAI API key (entered in Settings)

## Install and run
```bash
npm i -g mnemo-app      # final package name to be confirmed
mnemo                   # starts server + web UI, opens http://127.0.0.1:4321
```
On first start, Mnemo asks for a data folder (default: `~/Documents/Mnemo Data`) and detects available agents.

## From source (developers)
```bash
git clone https://github.com/<you>/mnemo && cd mnemo
corepack enable && pnpm install
pnpm dev
```

## Using it on your phone
1. Settings → Remote access → enable it and set a password.
2. Reach your PC over your VPN (NetBird/Tailscale) at `http://<pc-ip>:4321`.
3. In the phone browser choose "Add to Home Screen", which installs the PWA.
The PC must be running Mnemo. AI features run on the PC.

## Home server (Docker)
`docker compose up -d` with the provided compose file. Claude Code/Codex must be installed and logged in inside the container (volume-mounted config), or use Ollama/API keys.

## Syncing data between machines
Point Mnemo's data folder at a Syncthing or Nextcloud folder. Run only one Mnemo instance per data folder at a time.
