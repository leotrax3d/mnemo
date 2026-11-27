/**
 * Codex provider via `codex app-server` (JSON-RPC 2.0, one JSON object per line over stdio).
 *
 * Protocol read from the openai/codex sources (codex-rs/app-server-protocol, v2) on 2026-11-26,
 * because the Codex CLI isn't installed on the development machine. Not yet run against a real
 * Codex; see docs/STATUS.md.
 *
 *   → initialize { clientInfo }            ← result
 *   → initialized (notification)
 *   → thread/start { cwd, model?, approvalPolicy, sandbox, developerInstructions, config }
 *     or thread/resume { threadId, … }      ← { thread: { id } }
 *   → turn/start { threadId, input: [{ type: "text", text }] }  ← { turn: { id } }
 *   ← item/agentMessage/delta { delta }     text
 *   ← item/started / item/completed { item: { type: "mcpToolCall", id, server, tool, arguments,
 *       status, result?, error? } }
 *   ← turn/completed { turn: { status: completed|interrupted|failed, error? } }
 *   → turn/interrupt { threadId, turnId }
 * Approval requests from the server are always declined: the only tools Codex may use are
 * mnemo's MCP tools, and the sandbox is read-only.
 */
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import {
  CommandNotFoundError,
  EventQueue,
  firstLine,
  killTree,
  lineReader,
  runCli,
  spawnCli,
} from "./process.js";
import {
  MCP_SERVER_NAME,
  type AgentEvent,
  type AgentProvider,
  type AgentSession,
  type DetectResult,
  type McpConfigFile,
  type SendMessage,
  type StartSessionOptions,
} from "./types.js";

export const CODEX_BIN = "codex";

interface RpcMessage {
  id?: number | string;
  method?: string;
  params?: Record<string, unknown>;
  result?: Record<string, unknown>;
  error?: { message?: string };
}

interface McpToolCallItem {
  type: "mcpToolCall";
  id: string;
  server: string;
  tool: string;
  arguments: unknown;
  status: "inProgress" | "completed" | "failed";
  result?: { content?: { type?: string; text?: string }[] } | null;
  error?: { message?: string } | null;
}

function isMcpItem(item: unknown): item is McpToolCallItem {
  return !!item && typeof item === "object" && (item as { type?: unknown }).type === "mcpToolCall";
}

/** Codex `config` overrides that register mnemo-mcp for this thread (dotted keys, like `-c`). */
export function codexMcpConfig(mcpConfigPath: string): Record<string, unknown> {
  const file = JSON.parse(fs.readFileSync(mcpConfigPath, "utf8")) as McpConfigFile;
  const server = file.mcpServers[MCP_SERVER_NAME];
  if (!server) throw new Error(`${mcpConfigPath} has no "${MCP_SERVER_NAME}" server`);
  return {
    [`mcp_servers.${MCP_SERVER_NAME}.command`]: server.command,
    [`mcp_servers.${MCP_SERVER_NAME}.args`]: server.args,
    ...(server.env ? { [`mcp_servers.${MCP_SERVER_NAME}.env`]: server.env } : {}),
  };
}

/** Maps a server notification to AgentEvents. `end` when the turn finished. */
export function mapCodexNotification(
  method: string,
  params: Record<string, unknown>,
): { events: AgentEvent[]; end: boolean } {
  const events: AgentEvent[] = [];
  switch (method) {
    case "item/agentMessage/delta":
      if (typeof params.delta === "string" && params.delta) {
        events.push({ type: "text", delta: params.delta });
      }
      break;
    case "item/started":
      if (isMcpItem(params.item) && params.item.server === MCP_SERVER_NAME) {
        events.push({
          type: "tool_call",
          id: params.item.id,
          name: params.item.tool,
          input: params.item.arguments,
        });
      }
      break;
    case "item/completed":
      if (isMcpItem(params.item) && params.item.server === MCP_SERVER_NAME) {
        const it = params.item;
        const text =
          it.error?.message ?? (it.result?.content ?? []).map((c) => c.text ?? "").join("\n");
        events.push({
          type: "tool_result",
          id: it.id,
          ok: it.status === "completed" && !it.error,
          summary: firstLine(text),
        });
      }
      break;
    case "error": {
      const err = params.error as { message?: string } | undefined;
      if (params.willRetry !== true) {
        events.push({ type: "error", message: firstLine(err?.message ?? "Codex error") });
      }
      break;
    }
    case "turn/completed": {
      const turn = params.turn as { status?: string; error?: { message?: string } } | undefined;
      if (turn?.status === "failed") {
        events.push({ type: "error", message: firstLine(turn.error?.message ?? "Turn failed") });
      }
      events.push({ type: "done" });
      return { events, end: true };
    }
  }
  return { events, end: false };
}

export class CodexSession implements AgentSession {
  readonly id: string;
  readonly #opts: StartSessionOptions;
  #child: ChildProcess | null = null;
  #nextId = 1;
  readonly #pending = new Map<
    number,
    { resolve: (r: Record<string, unknown>) => void; reject: (e: Error) => void }
  >();
  #threadId: string | undefined;
  #turnId: string | undefined;
  #turn: EventQueue<AgentEvent> | null = null;
  #ready: Promise<void> | null = null;

  constructor(opts: StartSessionOptions) {
    this.id = opts.sessionId;
    this.#opts = opts;
    this.#threadId = opts.resumeId;
  }

  get resumeId(): string | undefined {
    return this.#threadId;
  }

  #write(msg: RpcMessage): void {
    this.#child?.stdin?.write(`${JSON.stringify({ jsonrpc: "2.0", ...msg })}\n`);
  }

  #request(method: string, params: Record<string, unknown>): Promise<Record<string, unknown>> {
    const id = this.#nextId++;
    return new Promise((resolve, reject) => {
      this.#pending.set(id, { resolve, reject });
      this.#write({ id, method, params });
    });
  }

  #onMessage(msg: RpcMessage): void {
    if (msg.id !== undefined && msg.method) {
      // Server → client request (approvals, elicitation): always decline.
      const decline = msg.method.includes("elicitation")
        ? { action: "decline" }
        : { decision: "decline" };
      this.#write({ id: msg.id, result: decline });
      return;
    }
    if (msg.id !== undefined) {
      const p = this.#pending.get(Number(msg.id));
      this.#pending.delete(Number(msg.id));
      if (msg.error) p?.reject(new Error(msg.error.message ?? "Codex request failed"));
      else p?.resolve(msg.result ?? {});
      return;
    }
    if (msg.method) {
      const { events, end } = mapCodexNotification(msg.method, msg.params ?? {});
      for (const e of events) this.#turn?.push(e);
      if (end) {
        this.#turnId = undefined;
        this.#turn?.end();
        this.#turn = null;
      }
    }
  }

  async #start(): Promise<void> {
    const child = spawnCli(CODEX_BIN, ["app-server"], {
      cwd: this.#opts.workspaceDir,
      stdio: ["pipe", "pipe", "pipe"],
    });
    this.#child = child;
    let stderr = "";
    const reader = lineReader((raw) => {
      try {
        this.#onMessage(JSON.parse(raw) as RpcMessage);
      } catch {
        // not JSON (log line)
      }
    });
    child.stdout?.setEncoding("utf8").on("data", (c: string) => reader.push(c));
    child.stderr?.setEncoding("utf8").on("data", (c: string) => {
      stderr = (stderr + c).slice(-2000);
    });
    child.stdin?.on("error", () => undefined);
    const onGone = (message: string) => {
      if (this.#child === child) this.#child = null;
      this.#ready = null;
      for (const p of this.#pending.values()) p.reject(new Error(message));
      this.#pending.clear();
      if (this.#turn) {
        this.#turn.push({ type: "error", message });
        this.#turn.end();
        this.#turn = null;
      }
    };
    child.on("error", (err) => onGone(`Could not start Codex: ${err.message}`));
    child.on("close", (code) => {
      const last = stderr.trim().split("\n").pop() ?? "";
      onGone(`Codex exited (${code ?? "killed"})${last ? `: ${last}` : ""}`);
    });

    await this.#request("initialize", { clientInfo: { name: "mnemo", version: "0.1.0" } });
    this.#write({ method: "initialized" });
    const common = {
      cwd: this.#opts.workspaceDir,
      approvalPolicy: "never",
      sandbox: "read-only",
      developerInstructions: this.#opts.systemPrompt,
      ...(this.#opts.noTools ? {} : { config: codexMcpConfig(this.#opts.mcpConfigPath) }),
      ...(this.#opts.model ? { model: this.#opts.model } : {}),
    };
    const res = this.#threadId
      ? await this.#request("thread/resume", { threadId: this.#threadId, ...common })
      : await this.#request("thread/start", common);
    const thread = res.thread as { id?: string } | undefined;
    if (!thread?.id) throw new Error("Codex did not return a thread id");
    this.#threadId = thread.id;
  }

  send(msg: SendMessage): AsyncIterable<AgentEvent> {
    if (this.#turn) throw new Error("a turn is already running in this session");
    const turn = new EventQueue<AgentEvent>();
    this.#turn = turn;
    void (async () => {
      try {
        this.#ready ??= this.#start();
        await this.#ready;
        const text = msg.attachments?.length
          ? `${msg.text}\n\nAttached files:\n${msg.attachments.map((a) => `- ${a}`).join("\n")}`
          : msg.text;
        const res = await this.#request("turn/start", {
          threadId: this.#threadId,
          input: [
            ...(msg.images ?? []).map((img) => ({
              type: "image",
              url: `data:${img.mediaType};base64,${img.data}`,
            })),
            { type: "text", text, textElements: [] },
          ],
        });
        this.#turnId = (res.turn as { id?: string } | undefined)?.id;
      } catch (err) {
        turn.push({
          type: "error",
          message:
            err instanceof CommandNotFoundError
              ? "Codex is not installed. See Settings → Providers."
              : firstLine((err as Error).message),
        });
        turn.end();
        if (this.#turn === turn) this.#turn = null;
      }
    })();
    return turn;
  }

  async interrupt(): Promise<void> {
    const turn = this.#turn;
    if (this.#threadId && this.#turnId && this.#child) {
      const done = this.#request("turn/interrupt", {
        threadId: this.#threadId,
        turnId: this.#turnId,
      }).catch(() => undefined);
      const timeout = new Promise((r) => setTimeout(r, 3000).unref());
      await Promise.race([done, timeout]);
    }
    // If Codex didn't confirm with turn/completed, stop it hard.
    if (this.#turn === turn && turn) {
      const child = this.#child;
      this.#child = null;
      this.#ready = null;
      if (child) await killTree(child);
      turn.push({ type: "done" });
      turn.end();
      this.#turn = null;
    }
  }

  async close(): Promise<void> {
    const child = this.#child;
    this.#child = null;
    this.#ready = null;
    if (child) await killTree(child);
    this.#turn?.end();
    this.#turn = null;
  }
}

export function createCodexProvider(): AgentProvider {
  return {
    id: "codex",
    capabilities: { vision: true, tools: true, resume: true },
    async detect(): Promise<DetectResult> {
      const v = await runCli(CODEX_BIN, ["--version"]);
      if (!v || v.code !== 0) return { available: false, note: "codex CLI not found on PATH" };
      const version = v.stdout.trim().split(/\s/).pop() ?? v.stdout.trim();
      // Exit code only; the output (account details) is not kept.
      const s = await runCli(CODEX_BIN, ["login", "status"]);
      if (!s || s.code !== 0) return { available: false, version, note: "Not logged in" };
      return { available: true, version, note: "Logged in (adapter not yet verified)" };
    },
    startSession(opts) {
      return Promise.resolve(new CodexSession(opts));
    },
  };
}
