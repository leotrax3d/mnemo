# Installing Mnemo

## Requirements

- **Node.js 22 or newer** ([nodejs.org](https://nodejs.org))
- At least one AI backend ([setup guides](providers/README.md)):
  - **Claude Code**: `npm install -g @anthropic-ai/claude-code`, then `claude auth login`
  - **Codex**: `npm install -g @openai/codex`, then `codex login`
  - **Ollama**: install from ollama.com, then `ollama pull qwen3`
  - or an Anthropic/OpenAI API key (entered in Settings)

## One-line install (recommended)

Windows (PowerShell):

```powershell
irm https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/install.ps1 | iex
```

macOS / Linux:

```bash
curl -fsSL https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/install.sh | sh
```

The installer prints what it will do and asks first. It uses your Node.js if it is 22 or newer;
otherwise it downloads a portable Node.js 22 from nodejs.org (checked against its SHA-256 list)
into your user folder, so no admin rights or sudo are needed. Then it installs Mnemo with npm,
adds a Start menu/desktop shortcut (Windows), an app-menu entry (Linux) or
`~/Applications/Mnemo.command` (macOS), and starts Mnemo. Running it again updates Mnemo.

On first start a setup wizard walks you through the data folder, connecting an agent (with
one-click install and a connection test), phone access and your first workspace. Open it again
any time from Settings → Diagnostics.

- Check your setup: `mnemo doctor` (or Settings → Diagnostics); `mnemo doctor --zip report.zip`
  writes a redacted report for bug reports.
- Remove Mnemo: `mnemo uninstall` (asks first; your data folder is kept).

## Install and run with npm

```bash
npx mnemo-app --open          # run without installing
npm install -g mnemo-app      # or install the `mnemo` command
mnemo --open
```

The npm package is `mnemo-app` (the name `mnemo` was taken); the command it installs is `mnemo`.

| Option | Default | |
|---|---|---|
| `-p, --port` | `4321` | env `MNEMO_PORT` |
| `-d, --data-dir` | `~/Documents/Mnemo Data` (or `~/Mnemo` if it exists) | env `MNEMO_DATA_DIR`; the setup wizard can pick another |
| `--host` | `127.0.0.1` | anything else turns on remote access (logins required), env `MNEMO_HOST` |
| `--open` | off | open the browser when ready |

Stop with `Ctrl+C`. To start Mnemo with your computer, use your OS's tools (a Windows scheduled task "At log on", a macOS LaunchAgent, a systemd user service running `mnemo`).

## From source

```bash
git clone https://github.com/leotrax3d/mnemo && cd mnemo
corepack enable && pnpm install
pnpm start          # builds the web app, then runs it like the installed version
pnpm dev            # development: hot reload on http://127.0.0.1:5173
```

To build the npm tarball yourself: `pnpm release:build`, then `npm install -g ./release/mnemo-app-0.1.0.tgz`.

## Using it on your phone

1. Settings → Remote access → set a password → **Allow other devices** → restart Mnemo.
2. Reach your computer over your VPN (NetBird/Tailscale) at `http://<computer-ip>:4321`.
3. Log in, then **Add to Home Screen** in the phone browser to install the app.

The computer must be running Mnemo; AI features run there. Details, HTTPS and security notes: [remote-access.md](remote-access.md).

## Home server (Docker)

On a server with Docker and its Compose plugin, run:

```bash
curl -fsSL https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/home-server.sh | sh
```

The installer downloads Mnemo from its official repository, selects the IPv4 address on a
single-LAN server, and starts private HTTPS. It keeps a local deployment under
`~/.local/share/mnemo-server`. If one server has several LAN addresses, choose the
hostname or IPv4 address your devices use:

```bash
curl -fsSL https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/home-server.sh | sh -s -- --host 192.168.1.20
```

From a checkout, run the same installer locally:

```bash
sh install/home-server.sh --host 192.168.1.20 --local
```

The installer generates a login password in `.env.mnemo` and shows its location.
Mnemo data and the HTTPS certificates live in separate persistent Docker volumes.

For local HTTPS, export the server's public root certificate once:

```bash
curl -fsSL https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/home-server.sh | sh -s -- --ca > mnemo-root.crt
```

Copy the public certificate from the server over a trusted channel, such as SSH, and
install it as a trusted root on each device. On iPhone or iPad, enable full trust after
installing the profile. Open `https://192.168.1.20` and enter the `MNEMO_PASSWORD` from
`.env.mnemo`. Use **Settings → Remote access** after signing in to pair another device.
[Apple's certificate trust instructions](https://support.apple.com/en-us/102390)

If you already have a public DNS name pointing to the server and inbound TCP 443 reaches
it, select public HTTPS. Caddy obtains and renews the certificate automatically.
[Caddy's automatic HTTPS documentation](https://caddyserver.com/docs/automatic-https)

```bash
curl -fsSL https://raw.githubusercontent.com/leotrax3d/mnemo/main/install/home-server.sh | sh -s -- --host mnemo.example.com --public
```

Run the same installer again to update an installation. It backs up your existing
Mnemo data and keeps its login password and certificate storage.
See [Backups and restore](BACKUPS.md) for recovery.

**AI backends in Docker:**

- **Ollama** on the host or another machine: set its address in Settings → Providers (e.g. `http://192.168.1.20:11434`; on Docker Desktop `http://host.docker.internal:11434`). Make Ollama listen on the network (`OLLAMA_HOST=0.0.0.0`).
- **API keys** work as is.
- **Claude Code / Codex** must be installed **and logged in inside the container**; the `agent-home` volume keeps the login across restarts:
  ```bash
  docker compose exec -u root mnemo npm install -g @anthropic-ai/claude-code
  docker compose exec mnemo claude auth login
  ```
  Reinstall after rebuilding the image, or extend the Dockerfile with that `npm install -g` line. Check your provider's terms before running a personal subscription on a shared server.

If port 443 already belongs to a reverse proxy you manage, use the
[existing HTTPS proxy instructions](remote-access.md#option-2-a-reverse-proxy-with-https).

## Syncing data between machines

Point Mnemo's data folder at a Syncthing or Nextcloud folder, run only one Mnemo per folder at a time, and exclude `mnemo.db*`, `.runtime` and `api.json`. See [remote-access.md](remote-access.md#syncing-your-data-folder-syncthing-nextcloud).
