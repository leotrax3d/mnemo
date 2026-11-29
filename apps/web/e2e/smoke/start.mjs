/**
 * Smoke-test server: a fresh data folder whose default provider is the fake Ollama, then the
 * real `mnemo` CLI (built web app + API on one port). Run by playwright.smoke.config.ts.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { startFakeOllama } from "./fake-ollama.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "../../../..");
const OLLAMA_PORT = 11998;
const PORT = process.env.SMOKE_PORT ?? "4499";

const data = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-smoke-"));
fs.writeFileSync(
  path.join(data, "settings.json"),
  JSON.stringify({
    defaultProvider: "ollama",
    providers: { ollama: { host: `http://127.0.0.1:${OLLAMA_PORT}`, model: "fake:1b" } },
  }),
);
const timeline = path.join(repo, "packages", "timeline-plugin");
const plugins = path.join(data, "plugins");
const timelineDir = path.join(plugins, "timeline");
fs.mkdirSync(timelineDir, { recursive: true });
fs.copyFileSync(
  path.join(timeline, "mnemo.plugin.json"),
  path.join(timelineDir, "mnemo.plugin.json"),
);
fs.cpSync(path.join(timeline, "dist"), path.join(timelineDir, "dist"), { recursive: true });
const permissionDir = path.join(plugins, "permission-fixture");
fs.mkdirSync(path.join(permissionDir, "dist"), { recursive: true });
fs.writeFileSync(
  path.join(permissionDir, "mnemo.plugin.json"),
  JSON.stringify({
    name: "permission-fixture",
    version: "1.0.0",
    mnemoApi: "1.0.0",
    permissions: ["filesystem"],
  }),
);
fs.writeFileSync(
  path.join(permissionDir, "dist", "plugin.cjs"),
  "module.exports.default = { schema: { safeParse() {} }, renderer: () => null, tools: {} };",
);
await startFakeOllama(OLLAMA_PORT);
const cleanup = () => fs.rmSync(data, { recursive: true, force: true, maxRetries: 3 });
process.on("exit", cleanup);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(0));

process.argv = [process.argv[0], "mnemo", "--http", "--port", PORT, "--data-dir", data];
await import(pathToFileURL(path.join(repo, "bin", "mnemo.mjs")).href);
