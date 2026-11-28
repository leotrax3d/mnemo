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
       mnemo uninstall [--yes]                remove Mnemo and its shortcuts (keeps your data)

Options:
  -p, --port <port>      Port (default 4321, env MNEMO_PORT)
      --host <address>   Listen address (default 127.0.0.1, env MNEMO_HOST). Anything else
                         turns on remote access: other devices must log in.
  -d, --data-dir <dir>   Data folder (default ~/Mnemo, env MNEMO_DATA_DIR)
      --open             Open the browser when ready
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
let args = {};
try {
  // Maintenance commands parse their own flags.
  if (command !== "doctor" && !backupCommand)
    args = parseArgs({
      options: {
        port: { type: "string", short: "p" },
        host: { type: "string" },
        "data-dir": { type: "string", short: "d" },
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
if (command === "doctor" || backupCommand) {
  const require = createRequire(path.join(layout.server, "package.json"));
  const { register } = await import(pathToFileURL(require.resolve("tsx/esm/api")).href);
  register();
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

if (args.open) {
  const port = process.env.MNEMO_PORT || "4321";
  const url = `http://127.0.0.1:${port}`;
  // Opens once the server answers; never fails the start.
  const openWhenReady = async () => {
    for (let i = 0; i < 60; i++) {
      try {
        const res = await fetch(`${url}/api/health`);
        if (res.ok) break;
      } catch {
        // not up yet
      }
      await new Promise((r) => setTimeout(r, 500));
    }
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
  };
  void openWhenReady();
}

await import(pathToFileURL(path.join(layout.server, "src", "main.ts")).href);
