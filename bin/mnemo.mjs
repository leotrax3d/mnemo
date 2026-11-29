#!/usr/bin/env node
/**
 * `mnemo`: starts the Mnemo server with the built web app on one port.
 *
 * Works from the published package (packages bundled under node_modules/@mnemo, web build in
 * ./web) and from a repository checkout (apps/server, apps/web/dist after `pnpm build`).
 * The TypeScript sources run through tsx, the same way as in development.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));

const HELP = `mnemo ${pkg.version}: local-first learning tools on top of the AI agents you already have

Usage: mnemo [options]
       mnemo doctor [--zip <file>] [--json]   check Node, port, data folder, agents, MCP, Ollama
       mnemo backup [--list]                  create a snapshot or list backups
       mnemo restore <id> --to <folder>       restore a backup into a new folder
       mnemo trust-local-https                trust this installation's local HTTPS root
       mnemo untrust-local-https              remove this installation's local HTTPS trust
       mnemo uninstall [--yes]                remove Mnemo and its shortcuts (keeps your data)

Options:
  -p, --port <port>      Port (default 4321, env MNEMO_PORT)
      --host <address>   Loopback listener address (env MNEMO_HOST)
  -d, --data-dir <dir>   Data folder (default ~/Mnemo, env MNEMO_DATA_DIR)
      --open             Open the browser when ready
      --https            Serve desktop HTTPS on 127.0.0.1 (the default)
      --https-port <n>   Port for desktop HTTPS (env MNEMO_HTTPS_PORT)
      --trust-local-https   Explicitly trust Mnemo's local root for this user
      --http             Use loopback HTTP for development, tests, or local recovery
      --proxy-backend    Use an authenticated private backend for your existing HTTPS proxy
  -v, --version          Print the version
  -h, --help             Show this help

Remote access, VPN and HTTPS: https://github.com/leotrax3d/mnemo/blob/main/docs/remote-access.md
`;

const [major] = process.versions.node.split(".").map(Number);
if ((major ?? 0) < 22) {
  console.error(`Mnemo needs Node.js 22 or newer (this is ${process.versions.node}).`);
  process.exit(1);
}

const command = process.argv[2];
if (command === "uninstall") {
  const { uninstall } = await import("./uninstall.mjs");
  process.exit(await uninstall(process.argv.slice(3)));
}

const backupCommand = command === "backup" || command === "restore";
const trustCommand = command === "trust-local-https" || command === "untrust-local-https";
let args = {};
try {
  // Maintenance commands parse their own flags.
  if (command !== "doctor" && !backupCommand && !trustCommand)
    args = parseArgs({
      options: {
        port: { type: "string", short: "p" },
        host: { type: "string" },
        "data-dir": { type: "string", short: "d" },
        https: { type: "boolean" },
        "https-port": { type: "string" },
        "trust-local-https": { type: "boolean" },
        http: { type: "boolean" },
        "proxy-backend": { type: "boolean" },
        open: { type: "boolean" },
        version: { type: "boolean", short: "v" },
        help: { type: "boolean", short: "h" },
      },
      strict: true,
    }).values;
} catch (err) {
  console.error(`${err instanceof Error ? err.message : String(err)}\n\n${HELP}`);
  process.exit(2);
}
if (args.help) {
  process.stdout.write(HELP);
  process.exit(0);
}
if (args.version) {
  console.log(pkg.version);
  process.exit(0);
}

const layouts = [
  { server: path.join(root, "node_modules", "@mnemo", "server"), web: path.join(root, "web") },
  { server: path.join(root, "apps", "server"), web: path.join(root, "apps", "web", "dist") },
];
const layout = layouts.find((l) => fs.existsSync(path.join(l.server, "src", "main.ts")));
if (!layout) {
  console.error("Mnemo's server files are missing; reinstall the package.");
  process.exit(1);
}
if (command === "doctor" || backupCommand || trustCommand) {
  const require = createRequire(path.join(layout.server, "package.json"));
  const { register } = await import(pathToFileURL(require.resolve("tsx/esm/api")).href);
  register();
  if (trustCommand) {
    const { manageDesktopTrust } = await import(
      pathToFileURL(path.join(layout.server, "src", "desktop-https.ts")).href
    );
    const removing = command === "untrust-local-https";
    try {
      await manageDesktopTrust(removing);
      console.log(
        removing
          ? "Mnemo desktop HTTPS trust removed."
          : "Mnemo desktop HTTPS root trusted for this user.",
      );
    } catch (error) {
      console.error(error instanceof Error ? error.message : String(error));
      process.exitCode = 1;
    }
    process.exit(process.exitCode ?? 0);
  }
  if (backupCommand) {
    const { runBackupCommand } = await import(
      pathToFileURL(path.join(layout.server, "src", "cli", "backup.ts")).href
    );
    process.exit(await runBackupCommand(command, process.argv.slice(3)));
  }
  await import(pathToFileURL(path.join(layout.server, "src", "cli", "doctor.ts")).href);
  process.exit(process.exitCode ?? 0);
}
if (!fs.existsSync(path.join(layout.web, "index.html"))) {
  console.error(`No web build at ${layout.web}. In a checkout, run \`pnpm build\` first.`);
  process.exit(1);
}

if (args.port) process.env.MNEMO_PORT = args.port;
if (args.host) process.env.MNEMO_HOST = args.host;
if (args["data-dir"]) process.env.MNEMO_DATA_DIR = path.resolve(args["data-dir"]);
process.env.MNEMO_WEB_DIR = layout.web;
process.env.NODE_ENV ??= "production";

const require = createRequire(path.join(layout.server, "package.json"));
const { register } = await import(pathToFileURL(require.resolve("tsx/esm/api")).href);
register();

async function openBrowser(url) {
  const { spawn } = await import("node:child_process");
  const cmd =
    process.platform === "win32"
      ? ["cmd", ["/c", "start", "", url]]
      : process.platform === "darwin"
        ? ["open", [url]]
        : ["xdg-open", [url]];
  spawn(cmd[0], cmd[1], { stdio: "ignore", detached: true, windowsHide: true })
    .on("error", () => {})
    .unref();
}

const startApp = () => import(pathToFileURL(path.join(layout.server, "src", "main.ts")).href);
const { readConfig, isLoopbackHost } = await import(
  pathToFileURL(path.join(layout.server, "src", "config.ts")).href
);
const isProxyBackend = args["proxy-backend"] || process.env.MNEMO_PROXY_BACKEND === "container";
const managedHttps = !args.http && !isProxyBackend;
if (
  (!managedHttps && (args.https || args["https-port"] || args["trust-local-https"])) ||
  (args.http && isProxyBackend) ||
  (isProxyBackend && args.open)
) {
  console.error("Choose desktop HTTPS, explicit loopback HTTP, or a private proxy backend.");
  process.exit(2);
}
if (managedHttps) {
  const desktop = await import(
    pathToFileURL(path.join(layout.server, "src", "desktop-https.ts")).href
  );
  const { RemoteStore } = await import(
    pathToFileURL(path.join(layout.server, "src", "remote", "settings.ts")).href
  );
  try {
    const config = readConfig();
    const lan = new RemoteStore(config.dataRoot).get().enabled;
    const ports = desktop.desktopHttpsPorts(
      config.host,
      lan || config.forceRemote,
      String(config.port),
      args["https-port"] ?? process.env.MNEMO_HTTPS_PORT,
    );
    process.env.MNEMO_HOST = "127.0.0.1";
    const prepared = await desktop.prepareDesktopHttps(ports.backend, ports.frontend);
    await startApp();
    const proxy = await desktop.launchDesktopHttps(prepared);
    proxy.once("exit", () => console.error("The desktop HTTPS listener stopped."));
    console.log(`Mnemo desktop HTTPS: ${prepared.url}`);
    if (args["trust-local-https"]) {
      try {
        await desktop.manageDesktopTrust();
      } catch (error) {
        console.error(error instanceof Error ? error.message : String(error));
      }
    }
    const trusted = await desktop.trustedDesktopHttps(prepared.url);
    if (args.open && trusted) {
      await openBrowser(prepared.url);
    } else if (!trusted) {
      console.log(`Public root certificate: ${prepared.root}`);
      console.log("Run mnemo trust-local-https to approve this certificate before opening Mnemo.");
    }
  } catch (error) {
    console.error(error instanceof Error ? error.message : String(error));
    process.exit(1);
  }
} else {
  const config = readConfig();
  const privateContainer = isProxyBackend && config.containerBackend;
  if (!isLoopbackHost(config.host) && !privateContainer) {
    console.error(
      "The native Mnemo backend is loopback-only. Use the managed HTTPS homeserver installer for remote access.",
    );
    process.exit(1);
  }
  process.env.MNEMO_HOST = privateContainer ? config.host : "127.0.0.1";
  process.env.MNEMO_REMOTE = isProxyBackend ? "1" : "0";
  if (args.open) {
    const url = `http://127.0.0.1:${config.port}`;
    // Opens once the server answers; never fails the start.
    const openWhenReady = async () => {
      for (let i = 0; i < 60; i++) {
        try {
          const res = await fetch(`${url}/api/health`);
          if (res.ok) {
            await openBrowser(url);
            return;
          }
        } catch {
          // not up yet
        }
        await new Promise((r) => setTimeout(r, 500));
      }
    };
    void openWhenReady();
  }
  await startApp();
}
