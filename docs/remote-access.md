# Remote access, VPN, HTTPS and folder sync

Mnemo runs on one computer. By default it only listens on that computer (`127.0.0.1`) and nobody else can reach it. This page covers using it from your phone or another computer, and keeping your data in sync.

AI features always run on the computer running Mnemo: your phone only shows the app.

## How it works

- **Off by default.** Turn it on in **Settings → Remote access**: set a password (at least 10 characters), tick **Allow other devices**, and restart Mnemo. It then listens on all network interfaces (`0.0.0.0`), and Settings lists the addresses to open on the other device.
- **This computer never needs a login.** Requests from the machine itself go through as before.
- **Every other device logs in**, with the password or a **pairing code**. Pairing codes are one-time, 8 characters, valid for 10 minutes: create one in Settings on this computer and type it into the phone, so the phone never needs the password.
- **Sessions** last 30 days in an `HttpOnly`, `SameSite=Strict` cookie (`Secure` when the connection is HTTPS). Settings lists signed-in devices; sign out any of them there. Changing the password signs out all devices.
- **CSRF protection:** every change a logged-in device makes carries a per-session token, and requests from other websites (foreign `Origin`) are refused, including WebSocket connections.
- **Brute force:** 10 wrong passwords or codes from one address lock it out for 10 minutes.
- The password is stored as an argon2id hash in `<data folder>/remote.json`; sessions are hashed in `mnemo.db`.
- Links pasted for ingest can't point at your local network (router pages, NAS, other services), so a remote login can't be used to probe it. `MNEMO_ALLOW_PRIVATE_URLS=1` lifts this for trusted intranets.

Environment variables (they win over Settings):

| Variable | Effect |
|---|---|
| `MNEMO_HOST=0.0.0.0` | Listen on all interfaces (remote access on, login required). `127.0.0.1` forces local-only. |
| `MNEMO_PASSWORD=…` | Sets the password at start (Docker, headless servers without a browser). |
| `MNEMO_REMOTE=1` | Require logins while still listening on `127.0.0.1` (Mnemo behind a reverse proxy on the same machine). |
| `MNEMO_PORT=4321` | Port. |

> **Don't expose Mnemo directly to the internet.** Use a VPN or a reverse proxy with HTTPS. Over plain HTTP on a LAN, the password and cookie travel unencrypted on that network.

## Option 1: a mesh VPN (recommended)

[NetBird](https://netbird.io) and [Tailscale](https://tailscale.com) connect your devices into a private, encrypted network that works from anywhere, with no open ports on your router. Both encrypt all traffic (WireGuard), so plain `http://` inside the VPN is fine.

1. Install NetBird or Tailscale on the computer running Mnemo and on your phone, and sign both into the same network.
2. In Mnemo: Settings → Remote access → set a password → Allow other devices → restart Mnemo.
3. On the phone, open `http://<computer's VPN address>:4321`, e.g. `http://100.101.102.103:4321` (shown in the NetBird/Tailscale app; Tailscale MagicDNS names like `http://desktop:4321` work too).
4. Log in with the password or a pairing code, then **Add to Home Screen** to install the app.

To limit access further, use the VPN's access controls (NetBird policies, Tailscale ACLs) so only your devices may reach port 4321.

## Option 2: a reverse proxy with HTTPS

Put Caddy or nginx in front of Mnemo when you want a real domain and certificate (for example on a home server). Run Mnemo on loopback with logins required:

```bash
MNEMO_REMOTE=1 MNEMO_PASSWORD='a long password' mnemo
```

**Caddy** (gets certificates automatically; WebSockets work out of the box):

```caddyfile
mnemo.example.com {
  reverse_proxy 127.0.0.1:4321
}
```

**nginx:**

```nginx
server {
  listen 443 ssl;
  server_name mnemo.example.com;
  # ssl_certificate / ssl_certificate_key …
  client_max_body_size 100m;           # PDF uploads

  location / {
    proxy_pass http://127.0.0.1:4321;
    proxy_set_header Host $host;          # required: Mnemo checks Origin against Host
    proxy_set_header X-Forwarded-For $proxy_add_x_forwarded_for;
    proxy_set_header X-Forwarded-Proto $scheme;   # marks the cookie Secure
    proxy_http_version 1.1;
    proxy_set_header Upgrade $http_upgrade;       # live updates (WebSocket)
    proxy_set_header Connection "upgrade";
    proxy_read_timeout 1h;
  }
}
```

Requests that arrive through a proxy (they carry `X-Forwarded-For`) always need a login, even though they come from the same machine.

Tailscale users can also get HTTPS without a domain: `tailscale serve --bg 4321` publishes Mnemo as `https://<machine>.<tailnet>.ts.net` inside your tailnet (start Mnemo with `MNEMO_REMOTE=1`).

## Option 3: home network only

Turning on remote access is enough for devices on the same Wi-Fi: open `http://<computer's LAN address>:4321` (listed in Settings). Traffic is unencrypted on your network, so prefer a VPN if other people share it.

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
