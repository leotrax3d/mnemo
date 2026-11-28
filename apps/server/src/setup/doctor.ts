/**
 * Diagnostics shared by `mnemo doctor` and Settings → Diagnostics: Node version, port, data
 * folder, agent CLIs and their login state, the MCP server, Ollama and its model's tool support.
 * Every failed check says how to fix it; some carry a one-click action for the UI.
 *
 * Checks never read credentials: login state comes from the CLIs' own status commands.
 */
import {
  RECOMMENDED_OLLAMA_MODEL,
  type DiagnosticCheck,
  type DiagnosticsReport,
  type ProviderId,
} from "@mnemo/core";
import {
  DEFAULT_OLLAMA_HOST,
  buildMcpConfig,
  createClaudeCodeProvider,
  createCodexProvider,
  resolveCommand,
  type DetectResult,
} from "@mnemo/providers";
import { spawn } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { strToU8, zipSync } from "fflate";

export const MIN_NODE_MAJOR = 22;

export interface DoctorDeps {
  version: string;
  dataRoot: string;
  port: number;
  /** "server": the running server calls this (the port is ours). "cli": standalone. */
  mode: "server" | "cli";
  defaultProvider: ProviderId;
  ollama: { host: string; model?: string | undefined };
  hasKey: (id: "anthropic-api" | "openai-api") => boolean;
  /** Replaceable in tests. */
  nodeVersion?: string;
  detect?: (id: "claude-code" | "codex") => Promise<DetectResult>;
  findCommand?: (cmd: string) => string | null;
  mcpCheck?: () => Promise<{ ok: boolean; detail: string }>;
  portCheck?: (port: number) => Promise<"free" | "mnemo" | "taken">;
  fetch?: typeof fetch;
}

export async function runDoctor(d: DoctorDeps): Promise<DiagnosticsReport> {
  const checks = await Promise.all([
    Promise.resolve(nodeCheck(d.nodeVersion ?? process.versions.node)),
    portCheck(d),
    Promise.resolve(dataCheck(d.dataRoot)),
    agentCheck(d, "claude-code"),
    agentCheck(d, "codex"),
    mcpCheck(d),
    ollamaCheck(d),
    apiKeyCheck(d),
  ]);
  return { version: d.version, createdAt: new Date().toISOString(), checks: checks.flat() };
}

export function nodeCheck(version: string): DiagnosticCheck {
  const major = Number(version.split(".")[0]);
  return major >= MIN_NODE_MAJOR
    ? { id: "node", label: "Node.js", status: "ok", detail: `v${version}` }
    : {
        id: "node",
        label: "Node.js",
        status: "fail",
        detail: `v${version} is too old; Mnemo needs ${MIN_NODE_MAJOR} or newer.`,
        fix: "Install Node.js 22 LTS from nodejs.org, or re-run the Mnemo installer.",
      };
}

async function portCheck(d: DoctorDeps): Promise<DiagnosticCheck> {
  const base = { id: "port", label: `Port ${d.port}` };
  if (d.mode === "server") return { ...base, status: "ok", detail: "Mnemo is listening here." };
  const state = await (d.portCheck ?? probePort)(d.port);
  if (state === "free") return { ...base, status: "ok", detail: "Free; Mnemo can start." };
  if (state === "mnemo") return { ...base, status: "ok", detail: "Mnemo is already running." };
  return {
    ...base,
    status: "fail",
    detail: "Another program uses this port.",
    fix: `Start Mnemo on another port: mnemo --port ${d.port + 1}`,
  };
}

export async function probePort(port: number): Promise<"free" | "mnemo" | "taken"> {
  try {
    const res = await fetch(`http://127.0.0.1:${port}/api/health`, {
      signal: AbortSignal.timeout(1500),
    });
    const body = (await res.json().catch(() => null)) as { name?: string } | null;
    if (body?.name === "mnemo") return "mnemo";
  } catch {
    // nothing answering HTTP
  }
  return new Promise((resolve) => {
    const srv = net.createServer();
    srv.once("error", () => resolve("taken"));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve("free")));
  });
}

export function dataCheck(dataRoot: string): DiagnosticCheck {
  const base = { id: "data", label: "Data folder" };
  try {
    fs.mkdirSync(dataRoot, { recursive: true });
    const probe = path.join(dataRoot, `.doctor-${process.pid}.tmp`);
    fs.writeFileSync(probe, "ok");
    fs.rmSync(probe);
    return { ...base, status: "ok", detail: redactPath(dataRoot) };
  } catch (err) {
    return {
      ...base,
      status: "fail",
      detail: `${redactPath(dataRoot)}: ${(err as NodeJS.ErrnoException).code ?? "not writable"}`,
      fix: "Pick a folder you own (Settings → Setup, or start with mnemo --data-dir <folder>).",
    };
  }
}

const AGENT = {
  "claude-code": { label: "Claude Code", bin: "claude", login: "claude auth login" },
  codex: { label: "Codex", bin: "codex", login: "codex login" },
} as const;

async function agentCheck(d: DoctorDeps, id: "claude-code" | "codex"): Promise<DiagnosticCheck> {
  const meta = AGENT[id];
  const base = { id: `agent:${id}`, label: meta.label };
  const optional = d.defaultProvider !== id;
  const find = d.findCommand ?? resolveCommand;
  if (!find(meta.bin)) {
    return {
      ...base,
      status: optional ? "skip" : "fail",
      detail: optional
        ? "Not installed (optional)."
        : "Not installed, but it's your default agent.",
      fix: `npm install -g ${id === "codex" ? "@openai/codex" : "@anthropic-ai/claude-code"}`,
      action: { kind: "install", provider: id },
    };
  }
  let r: DetectResult;
  try {
    r = await (d.detect ?? defaultDetect)(id);
  } catch (err) {
    r = { available: false, note: (err as Error).message };
  }
  const version = r.version ? ` ${r.version}` : "";
  if (r.available)
    return {
      ...base,
      status: "ok",
      detail: `${version.trim() || "Installed"}, ${r.note ?? "ready"}`,
    };
  return {
    ...base,
    status: optional ? "warn" : "fail",
    detail: `Installed${version}, ${r.note ?? "not ready"}.`,
    fix: `Log in once in a terminal: ${meta.login}`,
    action: { kind: "login", provider: id },
  };
}

function defaultDetect(id: "claude-code" | "codex"): Promise<DetectResult> {
  return (id === "claude-code" ? createClaudeCodeProvider() : createCodexProvider()).detect();
}

async function mcpCheck(d: DoctorDeps): Promise<DiagnosticCheck> {
  const base = { id: "mcp", label: "Mnemo tools (MCP server)" };
  const r = await (d.mcpCheck ?? (() => startMcp(d.dataRoot)))();
  return r.ok
    ? { ...base, status: "ok", detail: r.detail }
    : {
        ...base,
        status: "fail",
        detail: r.detail,
        fix: "Reinstall Mnemo (npm i -g mnemo-app). If it persists, attach the diagnostics zip to a bug report.",
      };
}

/** Starts mnemo-mcp over stdio and waits for its `initialize` answer. */
export function startMcp(
  dataRoot: string,
  timeoutMs = 15_000,
): Promise<{ ok: boolean; detail: string }> {
  const server = buildMcpConfig({ dataRoot, workspaceId: "doctor0000" }).mcpServers.mnemo;
  if (!server) return Promise.resolve({ ok: false, detail: "No MCP server configured." });
  return new Promise((resolve) => {
    const started = Date.now();
    const child = spawn(server.command, server.args, {
      stdio: ["pipe", "pipe", "pipe"],
      windowsHide: true,
    });
    let out = "";
    let err = "";
    const finish = (r: { ok: boolean; detail: string }) => {
      clearTimeout(timer);
      child.kill();
      resolve(r);
    };
    const timer = setTimeout(
      () =>
        finish({
          ok: false,
          detail: `No answer within ${timeoutMs / 1000}s. ${err.split("\n")[0] ?? ""}`.trim(),
        }),
      timeoutMs,
    );
    child.on("error", (e) => finish({ ok: false, detail: e.message }));
    child.stderr.setEncoding("utf8").on("data", (c: string) => (err += c));
    child.stdout.setEncoding("utf8").on("data", (c: string) => {
      out += c;
      if (out.includes('"serverInfo"'))
        finish({ ok: true, detail: `Started in ${Date.now() - started} ms.` });
    });
    child.on("exit", (code) => {
      if (!out.includes('"serverInfo"'))
        finish({
          ok: false,
          detail: `Exited with code ${code}. ${err.split("\n")[0] ?? ""}`.trim(),
        });
    });
    child.stdin.write(
      `${JSON.stringify({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: {
          protocolVersion: "2025-06-18",
          capabilities: {},
          clientInfo: { name: "mnemo-doctor", version: "1" },
        },
      })}\n`,
    );
  });
}

async function ollamaCheck(d: DoctorDeps): Promise<DiagnosticCheck[]> {
  const f = d.fetch ?? fetch;
  const host = (d.ollama.host || DEFAULT_OLLAMA_HOST).replace(/\/+$/, "");
  const isDefault = d.defaultProvider === "ollama";
  const base = { id: "ollama", label: "Ollama" };
  let models: string[];
  try {
    const res = await f(`${host}/api/tags`, { signal: AbortSignal.timeout(3000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    models =
      ((await res.json()) as { models?: { name: string }[] }).models?.map((m) => m.name) ?? [];
  } catch {
    return [
      {
        ...base,
        status: isDefault ? "fail" : "skip",
        detail: isDefault
          ? `Not reachable at ${host}, but it's your default agent.`
          : "Not running (optional).",
        fix: "Install Ollama from ollama.com and start it (ollama serve).",
      },
    ];
  }
  const out: DiagnosticCheck[] = [
    { ...base, status: "ok", detail: `Running at ${host}, ${models.length} model(s).` },
  ];
  const model = d.ollama.model ?? models[0];
  const mBase = { id: "ollama:model", label: "Ollama model" };
  if (!model) {
    out.push({
      ...mBase,
      status: isDefault ? "fail" : "warn",
      detail: "No model pulled yet.",
      fix: `ollama pull ${RECOMMENDED_OLLAMA_MODEL}`,
      action: { kind: "ollama-pull", model: RECOMMENDED_OLLAMA_MODEL },
    });
    return out;
  }
  try {
    const res = await f(`${host}/api/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
      signal: AbortSignal.timeout(5000),
    });
    if (res.status === 404) {
      out.push({
        ...mBase,
        status: isDefault ? "fail" : "warn",
        detail: `"${model}" isn't pulled.`,
        fix: `ollama pull ${model}`,
        action: { kind: "ollama-pull", model },
      });
      return out;
    }
    const info = (await res.json()) as { capabilities?: string[] };
    const tools = info.capabilities?.includes("tools");
    out.push(
      tools === false
        ? {
            ...mBase,
            status: isDefault ? "fail" : "warn",
            detail: `"${model}" can't call tools, so it can't create learning objects.`,
            fix: `Pull a tools-capable model: ollama pull ${RECOMMENDED_OLLAMA_MODEL}, then pick it in Settings → Providers.`,
            action: { kind: "ollama-pull", model: RECOMMENDED_OLLAMA_MODEL },
          }
        : { ...mBase, status: "ok", detail: `"${model}" supports tools.` },
    );
  } catch (err) {
    out.push({
      ...mBase,
      status: "warn",
      detail: `Couldn't check "${model}": ${(err as Error).message}`,
    });
  }
  return out;
}

function apiKeyCheck(d: DoctorDeps): DiagnosticCheck[] {
  const id = d.defaultProvider;
  if (id !== "anthropic-api" && id !== "openai-api") return [];
  return d.hasKey(id)
    ? [{ id: "api-key", label: "API key", status: "ok", detail: "Set for your default provider." }]
    : [
        {
          id: "api-key",
          label: "API key",
          status: "fail",
          detail: "Your default provider needs an API key.",
          fix: "Paste the key in Settings → Providers.",
          action: { kind: "open-settings", section: "providers" },
        },
      ];
}

/** Replaces the home directory and user name in paths and text with "~" / "<user>". */
export function redactPath(text: string, home = os.homedir(), user = safeUser()): string {
  let s = text;
  if (home) s = s.split(home).join("~").split(home.replace(/\\/g, "/")).join("~");
  if (user && user.length > 2) s = s.replace(new RegExp(escapeRe(user), "gi"), "<user>");
  return s;
}

function safeUser(): string {
  try {
    return os.userInfo().username;
  } catch {
    return "";
  }
}

const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

const SECRET_KEYS = /^(apiKey|token|password|passwordHash|hash|secret|csrf)$/i;

/** Deep copy with secrets replaced and paths redacted. */
export function redact(value: unknown): unknown {
  if (typeof value === "string") return redactPath(value);
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [
        k,
        SECRET_KEYS.test(k) ? (v ? "<redacted>" : v) : redact(v),
      ]),
    );
  }
  return value;
}

/**
 * Diagnostics zip for bug reports: the report, platform facts, and settings with keys,
 * password hashes and tokens removed and home paths replaced. No learning content, no chats.
 */
export function diagnosticsZip(report: DiagnosticsReport, dataRoot: string): Uint8Array {
  const readJson = (name: string): unknown => {
    try {
      return JSON.parse(fs.readFileSync(path.join(dataRoot, name), "utf8"));
    } catch {
      return null;
    }
  };
  const system = {
    platform: process.platform,
    release: os.release(),
    arch: process.arch,
    node: process.versions.node,
    cpus: os.cpus().length,
    memoryGb: Math.round(os.totalmem() / 1e9),
  };
  const files: Record<string, Uint8Array> = {
    "report.json": strToU8(JSON.stringify(redact(report), null, 2)),
    "system.json": strToU8(JSON.stringify(system, null, 2)),
    "settings.json": strToU8(JSON.stringify(redact(readJson("settings.json")), null, 2)),
    "remote.json": strToU8(JSON.stringify(redact(readJson("remote.json")), null, 2)),
    "README.txt": strToU8(
      "Mnemo diagnostics. API keys, password hashes, tokens and your user name were removed.\nNo learning content or chats are included.\n",
    ),
  };
  return zipSync(files, { level: 6 });
}
