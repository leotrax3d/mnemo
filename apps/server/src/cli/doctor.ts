/**
 * `mnemo doctor [--zip <file>] [--json]`: runs the same checks as Settings → Diagnostics without
 * a running server, prints each with its fix, and can write the redacted diagnostics zip.
 * Exit code 1 when a check failed.
 */
import { DEFAULT_OLLAMA_HOST } from "@mnemo/providers";
import fs from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { SettingsStore } from "../agents/settings.js";
import { readConfig } from "../config.js";
import { diagnosticsZip, runDoctor } from "../setup/doctor.js";

const MARK = { ok: "✓", warn: "!", fail: "✗", skip: "-" } as const;

const { values } = parseArgs({
  args: process.argv.slice(2).filter((a) => a !== "doctor"),
  options: {
    zip: { type: "string" },
    json: { type: "boolean" },
    "data-dir": { type: "string", short: "d" },
    port: { type: "string", short: "p" },
  },
  strict: false,
});
if (typeof values["data-dir"] === "string")
  process.env.MNEMO_DATA_DIR = path.resolve(values["data-dir"]);
if (typeof values.port === "string") process.env.MNEMO_PORT = values.port;

const config = readConfig();
const settings = new SettingsStore(config.dataRoot).get();
const version = (
  JSON.parse(fs.readFileSync(new URL("../../package.json", import.meta.url), "utf8")) as {
    version: string;
  }
).version;

const report = await runDoctor({
  version,
  dataRoot: config.dataRoot,
  port: config.port,
  mode: "cli",
  defaultProvider: settings.defaultProvider,
  ollama: {
    host: settings.providers.ollama?.host ?? DEFAULT_OLLAMA_HOST,
    model: settings.providers.ollama?.model,
  },
  hasKey: (id) => Boolean(settings.providers[id]?.apiKey),
});

if (values.json) process.stdout.write(`${JSON.stringify(report, null, 2)}\n`);
else {
  console.log(`Mnemo ${version} doctor\n`);
  for (const c of report.checks) {
    console.log(`${MARK[c.status]} ${c.label}: ${c.detail}`);
    if (c.fix && c.status !== "ok") console.log(`    fix: ${c.fix}`);
  }
}
if (typeof values.zip === "string") {
  const file = path.resolve(values.zip);
  fs.writeFileSync(file, diagnosticsZip(report, config.dataRoot));
  console.log(`\nDiagnostics (no keys, no learning content) written to ${file}`);
}
process.exitCode = report.checks.some((c) => c.status === "fail") ? 1 : 0;
