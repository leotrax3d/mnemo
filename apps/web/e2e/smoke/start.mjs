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
await startFakeOllama(OLLAMA_PORT);
const cleanup = () => fs.rmSync(data, { recursive: true, force: true, maxRetries: 3 });
process.on("exit", cleanup);
for (const s of ["SIGINT", "SIGTERM"]) process.on(s, () => process.exit(0));

process.argv = [process.argv[0], "mnemo", "--port", PORT, "--data-dir", data];
await import(pathToFileURL(path.join(repo, "bin", "mnemo.mjs")).href);
