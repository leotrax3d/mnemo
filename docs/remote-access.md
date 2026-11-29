# Remote access over HTTPS

The desktop installation uses loopback HTTPS. For a phone or another computer, the
[home-server installer](INSTALL.md#home-server-docker) bundles Caddy and keeps Mnemo's
HTTP backend on the private Docker network. The AI providers and learning data stay
on the computer running Mnemo.

Each device signs in with a password or a single-use pairing code. Create a pairing
code in **Settings → Remote access** after signing in. It expires after ten minutes.
Mnemo sessions use HttpOnly, SameSite=Strict and Secure cookies. Requests with
a session cookie also require a CSRF token for writes.

## Using a private VPN

NetBird and Tailscale can connect your devices without publishing Mnemo on your
router. Use the HTTPS homeserver endpoint at its selected VPN address. For local
certificate mode, install the exported public root on each client that accesses it.

## Option 2: a reverse proxy with HTTPS

If you already operate a reverse proxy, keep Mnemo on loopback unless it runs
on the private Docker network. Change old launchers using `MNEMO_REMOTE=1 mnemo`
to use the explicit proxy backend mode:

```bash
MNEMO_PASSWORD='choose-a-long-password' mnemo --proxy-backend
```

Have the proxy terminate HTTPS and forward to `127.0.0.1:4321`. Keep the original
Host and forward the HTTPS scheme so browser origin checks and Secure cookies work.
For example, Caddy handles these headers and WebSocket upgrades through its reverse
proxy directive.

```caddyfile
mnemo.example.com {
  reverse_proxy 127.0.0.1:4321
}
```

Remote requests forwarded by the proxy require login. For an existing direct LAN
installation, start `mnemo --http --open` locally, click **Clear old LAN setting**
in **Settings → Remote access**, and restart into desktop or homeserver HTTPS.
The recovery command listens on loopback.

## Docker

The [home-server installer](INSTALL.md#home-server-docker) starts Caddy with Mnemo. Its
only published port is TCP 443. The app service stays on the Docker network behind Caddy.
Every proxied browser signs in with the generated password or a pairing code. Caddy keeps
certificates and its local root in a persistent volume.

- Use local mode for a LAN address or hostname. Trust the exported public root on each client.
- Use public mode for a public DNS name that resolves to the server and accepts inbound
  TCP 443. Caddy uses the TLS-ALPN ACME challenge on that port.
- For a proxy you already operate, place the app and proxy on the same private container
  network. Start only the app service with `docker compose --env-file .env.mnemo up -d mnemo`
  and use `mnemo:4321` as an upstream after attaching that proxy to the project network.
  Keep the original Host and the proxy's forwarded HTTPS scheme so browser origin
  checks and Secure cookies work as intended.

## Syncing your data folder (Syncthing, Nextcloud)

All content lives in plain files in the data folder (default `~/Mnemo`): one JSON file per learning object, sources with their extracted Markdown, chats as JSONL. Mnemo watches the folder, so edits made by a sync tool appear in the open app.

- Point Mnemo at a synced folder with `mnemo --data-dir <folder>` (or `MNEMO_DATA_DIR`).
- **Run only one Mnemo per data folder at a time.** Two instances writing the same files will conflict.
- Review history, FSRS schedules and streaks live in `mnemo.db` (SQLite, WAL mode). Don't sync it live between two running computers; exclude `mnemo.db`, `mnemo.db-wal` and `mnemo.db-shm` and only move it while Mnemo is stopped. Content files can be rebuilt into the database with `pnpm rebuild-index`, review history cannot.
- Also exclude `.runtime/` (per-machine agent session files) and `api.json` (this computer's local API token).
- **Syncthing:** add a `.stignore` with `mnemo.db*`, `.runtime`, `api.json`.
- **Nextcloud:** add the same names under Settings → Sync → *Edit ignored files*, or sync a folder that holds only `workspaces/`.
