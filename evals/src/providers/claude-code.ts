/**
 * Runs a case through the locally installed, logged-in `claude` CLI, configured the way Mnemo's
 * claude-code provider will run it: print mode, stream-json, only the mnemo MCP server, only
 * mnemo tools plus Read/Skill, project settings only (the workspace's generated .claude/skills).
 * Flags checked against `claude --help` of Claude Code 2.1.332.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { CaseEnv } from "../env.js";
import type { RunRecord, ToolCallRecord } from "../shared.js";

const MCP_MAIN = fileURLToPath(new URL("../../../packages/mcp/src/main.ts", import.meta.url));
const TSX_LOADER = import.meta.resolve("tsx");
const PREFIX = "mcp__mnemo__";

export interface ClaudeOptions {
  model?: string | undefined;
  timeoutMs: number;
}

interface StreamEvent {
  type: string;
  subtype?: string;
  model?: string;
  message?: { content?: ContentBlock[] };
  result?: string;
  usage?: {
    input_tokens?: number;
    output_tokens?: number;
    cache_read_input_tokens?: number;
    cache_creation_input_tokens?: number;
  };
  num_turns?: number;
  total_cost_usd?: number;
  is_error?: boolean;
}
type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; is_error?: boolean; content?: unknown };

function firstLine(content: unknown): string {
  const text =
    typeof content === "string"
      ? content
      : Array.isArray(content)
        ? content.map((c: { text?: string }) => c.text ?? "").join(" ")
        : "";
  return text.split("\n")[0]?.slice(0, 200) ?? "";
}

/** Kills the whole process tree (Windows: taskkill /T), never just the shim. */
function killTree(pid: number | undefined): void {
  if (!pid) return;
  if (process.platform === "win32") {
    spawn("taskkill", ["/pid", String(pid), "/T", "/F"], { windowsHide: true });
  } else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      // already gone
    }
  }
}

export async function runClaudeCode(env: CaseEnv, opts: ClaudeOptions): Promise<RunRecord> {
  const mcpConfig = path.join(env.dataRoot, "mcp.json");
  fs.writeFileSync(
    mcpConfig,
    JSON.stringify({
      mcpServers: {
        mnemo: {
          command: process.execPath,
          args: [
            "--import",
            TSX_LOADER,
            MCP_MAIN,
            "--data-dir",
            env.dataRoot,
            "--workspace",
            env.workspace.id,
          ],
        },
      },
    }),
  );
  const args = [
    "-p",
    env.prompt,
    "--output-format",
    "stream-json",
    "--verbose",
    "--mcp-config",
    mcpConfig,
    "--strict-mcp-config",
    "--setting-sources",
    "project",
    "--tools",
    "Read,Skill",
    "--allowedTools",
    `${PREFIX}*`,
    "Read",
    "Skill",
    "--permission-mode",
    "dontAsk",
    "--no-session-persistence",
    ...(opts.model ? ["--model", opts.model] : []),
  ];
  const started = Date.now();
  const calls = new Map<string, ToolCallRecord>();
  const order: string[] = [];
  const record: RunRecord = {
    model: opts.model ?? "",
    toolCalls: [],
    reply: "",
    tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
    turns: 0,
    durationMs: 0,
  };

  await new Promise<void>((resolve) => {
    const child = spawn("claude", args, {
      cwd: env.workspaceDir,
      windowsHide: true,
      detached: process.platform !== "win32",
      stdio: ["ignore", "pipe", "pipe"],
    });
    const timer = setTimeout(() => {
      record.error = `timeout after ${Math.round(opts.timeoutMs / 1000)} s`;
      killTree(child.pid);
    }, opts.timeoutMs);
    let buf = "";
    let stderr = "";
    const onLine = (line: string) => {
      if (!line.trim()) return;
      let ev: StreamEvent;
      try {
        ev = JSON.parse(line) as StreamEvent;
      } catch {
        return;
      }
      if (ev.type === "system" && ev.subtype === "init" && ev.model) record.model = ev.model;
      for (const block of ev.message?.content ?? []) {
        if (block.type === "tool_use" && block.name.startsWith(PREFIX)) {
          calls.set(block.id, { name: block.name.slice(PREFIX.length), ok: true });
          order.push(block.id);
        } else if (block.type === "tool_result") {
          const call = calls.get(block.tool_use_id);
          if (call && block.is_error) {
            call.ok = false;
            call.error = firstLine(block.content);
          }
        }
      }
      if (ev.type === "result") {
        record.reply = ev.result ?? "";
        record.turns = ev.num_turns ?? 0;
        if (ev.total_cost_usd !== undefined) record.costUsd = ev.total_cost_usd;
        record.tokens = {
          input: ev.usage?.input_tokens ?? 0,
          cacheRead: ev.usage?.cache_read_input_tokens ?? 0,
          cacheWrite: ev.usage?.cache_creation_input_tokens ?? 0,
          output: ev.usage?.output_tokens ?? 0,
        };
        if (ev.is_error && !record.error)
          record.error = `claude reported an error: ${record.reply.slice(0, 200)}`;
      }
    };
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk: string) => {
      buf += chunk;
      let nl: number;
      while ((nl = buf.indexOf("\n")) >= 0) {
        onLine(buf.slice(0, nl));
        buf = buf.slice(nl + 1);
      }
    });
    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk: string) => {
      stderr = (stderr + chunk).slice(-2000);
    });
    child.on("error", (err) => {
      record.error = `could not start claude: ${err.message}`;
    });
    child.on("close", (code) => {
      clearTimeout(timer);
      onLine(buf);
      if (code !== 0 && !record.error) {
        record.error = `claude exited with ${code}: ${stderr.trim().split("\n").pop() ?? ""}`;
      }
      resolve();
    });
  });

  record.toolCalls = order.flatMap((id) => {
    const c = calls.get(id);
    return c ? [c] : [];
  });
  record.durationMs = Date.now() - started;
  return record;
}
