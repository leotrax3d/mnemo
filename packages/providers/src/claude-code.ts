/**
 * Claude Code provider: drives the user's installed, logged-in `claude` CLI. Mnemo never touches
 * its credentials; detection only runs `claude --version` and `claude auth status`.
 *
 * Flags checked against `claude --help` of Claude Code 2.1.332:
 * `-p --input-format stream-json --output-format stream-json --verbose --include-partial-messages`
 * keeps one process per session that reads user messages from stdin. `--mcp-config` +
 * `--strict-mcp-config` load only mnemo-mcp, `--tools Read,Skill` limits built-ins,
 * `--allowedTools` pre-approves them, `--permission-mode dontAsk` denies everything else,
 * `--setting-sources project` loads the workspace's generated `.claude/skills`.
 * After an interrupt (process tree killed) the next message respawns with `--resume <id>`.
 */
import type { ChildProcess } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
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
  MCP_TOOL_PREFIX,
  type AgentEvent,
  type AgentProvider,
  type AgentSession,
  type DetectResult,
  type SendMessage,
  type StartSessionOptions,
} from "./types.js";

export const CLAUDE_BIN = "claude";
export const SYSTEM_PROMPT_FILE = "system-prompt.md";

export function buildClaudeArgs(opts: {
  mcpConfigPath: string;
  systemPromptPath: string;
  model?: string | undefined;
  resumeId?: string | undefined;
  noTools?: boolean | undefined;
}): string[] {
  if (opts.noTools) {
    // One-shot text (tutor): no MCP servers, no built-in tools, our prompt replaces the default
    // one (far fewer tokens) and the session isn't saved.
    return [
      "-p",
      "--input-format",
      "stream-json",
      "--output-format",
      "stream-json",
      "--verbose",
      "--include-partial-messages",
      "--strict-mcp-config",
      "--setting-sources",
      "project",
      "--tools",
      "",
      "--permission-mode",
      "dontAsk",
      "--system-prompt-file",
      opts.systemPromptPath,
      "--no-session-persistence",
      ...(opts.model ? ["--model", opts.model] : []),
    ];
  }
  return [
    "-p",
    "--input-format",
    "stream-json",
    "--output-format",
    "stream-json",
    "--verbose",
    "--include-partial-messages",
    "--mcp-config",
    opts.mcpConfigPath,
    "--strict-mcp-config",
    "--setting-sources",
    "project",
    "--tools",
    "Read,Skill",
    "--allowedTools",
    `${MCP_TOOL_PREFIX}*,Read,Skill`,
    "--permission-mode",
    "dontAsk",
    "--append-system-prompt-file",
    opts.systemPromptPath,
    ...(opts.model ? ["--model", opts.model] : []),
    ...(opts.resumeId ? ["--resume", opts.resumeId] : []),
  ];
}

/** One stdin line in stream-json input format. */
export function userLine(msg: SendMessage): string {
  let text = msg.text;
  if (msg.attachments?.length) {
    text += `\n\nAttached files (read them with Read):\n${msg.attachments.map((a) => `- ${a}`).join("\n")}`;
  }
  const images = (msg.images ?? []).map((img) => ({
    type: "image",
    source: { type: "base64", media_type: img.mediaType, data: img.data },
  }));
  return `${JSON.stringify({ type: "user", message: { role: "user", content: [...images, { type: "text", text }] } })}\n`;
}

interface ClaudeUsage {
  input_tokens?: number;
  output_tokens?: number;
  cache_read_input_tokens?: number;
  cache_creation_input_tokens?: number;
}
type ContentBlock =
  | { type: "text"; text: string }
  | { type: "tool_use"; id: string; name: string; input: unknown }
  | { type: "tool_result"; tool_use_id: string; is_error?: boolean; content?: unknown }
  | { type: string };
interface ClaudeStreamLine {
  type: string;
  subtype?: string;
  session_id?: string;
  event?: { type?: string; delta?: { type?: string; text?: string } };
  message?: { content?: ContentBlock[] | string };
  parent_tool_use_id?: string | null;
  result?: string;
  is_error?: boolean;
  usage?: ClaudeUsage;
}

export interface ClaudeMapState {
  sessionId?: string;
  /** Tool use ids of mnemo calls, so results of other tools (Read, Skill) stay internal. */
  ownCalls: Set<string>;
}

function resultText(content: unknown): string {
  if (typeof content === "string") return content;
  if (Array.isArray(content)) {
    return content
      .map((c: unknown) =>
        c && typeof c === "object" && "text" in c && typeof c.text === "string" ? c.text : "",
      )
      .join("\n");
  }
  return "";
}

/**
 * Maps one stream-json line to AgentEvents. Text comes from partial deltas only (the full
 * assistant message repeats it); tool calls from assistant messages; results from user messages.
 * Returns `end: true` when the turn is over.
 */
export function mapClaudeLine(
  line: ClaudeStreamLine,
  state: ClaudeMapState,
): { events: AgentEvent[]; end: boolean } {
  const events: AgentEvent[] = [];
  if (line.session_id) state.sessionId = line.session_id;
  // Sub-agent traffic is never shown.
  if (line.parent_tool_use_id) return { events, end: false };
  switch (line.type) {
    case "stream_event": {
      const d = line.event?.delta;
      if (line.event?.type === "content_block_delta" && d?.type === "text_delta" && d.text) {
        events.push({ type: "text", delta: d.text });
      }
      break;
    }
    case "assistant":
      for (const b of Array.isArray(line.message?.content) ? line.message.content : []) {
        if (b.type === "tool_use" && "id" in b) {
          const own = b.name.startsWith(MCP_TOOL_PREFIX);
          if (own) state.ownCalls.add(b.id);
          events.push({
            type: "tool_call",
            id: b.id,
            name: own ? b.name.slice(MCP_TOOL_PREFIX.length) : b.name,
            input: b.input,
          });
        }
      }
      break;
    case "user":
      for (const b of Array.isArray(line.message?.content) ? line.message.content : []) {
        if (b.type === "tool_result" && "tool_use_id" in b) {
          events.push({
            type: "tool_result",
            id: b.tool_use_id,
            ok: !b.is_error,
            summary: firstLine(resultText(b.content)),
          });
        }
      }
      break;
    case "result": {
      if (line.is_error) {
        events.push({ type: "error", message: firstLine(line.result ?? "Claude Code failed") });
      }
      const u = line.usage ?? {};
      events.push({
        type: "done",
        usage: {
          input:
            (u.input_tokens ?? 0) +
            (u.cache_read_input_tokens ?? 0) +
            (u.cache_creation_input_tokens ?? 0),
          output: u.output_tokens ?? 0,
        },
      });
      return { events, end: true };
    }
  }
  return { events, end: false };
}

export class ClaudeCodeSession implements AgentSession {
  readonly id: string;
  readonly #opts: StartSessionOptions;
  readonly #systemPromptPath: string;
  #child: ChildProcess | null = null;
  #turn: EventQueue<AgentEvent> | null = null;
  #state: ClaudeMapState;
  #stderr = "";

  constructor(opts: StartSessionOptions, systemPromptPath: string) {
    this.id = opts.sessionId;
    this.#opts = opts;
    this.#systemPromptPath = systemPromptPath;
    this.#state = { ownCalls: new Set(), ...(opts.resumeId ? { sessionId: opts.resumeId } : {}) };
  }

  get resumeId(): string | undefined {
    return this.#state.sessionId;
  }

  #start(): ChildProcess {
    const env = { ...process.env };
    // A Mnemo server started from inside Claude Code must not make the child think it's nested.
    delete env.CLAUDECODE;
    const child = spawnCli(
      CLAUDE_BIN,
      buildClaudeArgs({
        mcpConfigPath: this.#opts.mcpConfigPath,
        systemPromptPath: this.#systemPromptPath,
        model: this.#opts.model,
        resumeId: this.#state.sessionId,
        noTools: this.#opts.noTools,
      }),
      { cwd: this.#opts.workspaceDir, env, stdio: ["pipe", "pipe", "pipe"] },
    );
    this.#stderr = "";
    const reader = lineReader((raw) => {
      if (this.#child !== child) return;
      let line: ClaudeStreamLine;
      try {
        line = JSON.parse(raw) as ClaudeStreamLine;
      } catch {
        return;
      }
      const { events, end } = mapClaudeLine(line, this.#state);
      for (const e of events) this.#turn?.push(e);
      if (end) this.#endTurn();
    });
    child.stdout?.setEncoding("utf8").on("data", (c: string) => reader.push(c));
    child.stderr?.setEncoding("utf8").on("data", (c: string) => {
      this.#stderr = (this.#stderr + c).slice(-2000);
    });
    child.stdin?.on("error", () => undefined);
    // Only the active process may fail the current turn: an interrupted one closes late.
    child.on("error", (err) => {
      if (this.#child === child) this.#fail(`Could not start Claude Code: ${err.message}`);
    });
    child.on("close", (code) => {
      reader.end();
      if (this.#child !== child) return;
      this.#child = null;
      const last =
        this.#stderr
          .trim()
          .split("\n")
          .filter((l) => l.trim() && !/^Node\.js v\d/.test(l))
          .pop() ?? "";
      this.#fail(`Claude Code exited (${code ?? "killed"})${last ? `: ${last}` : ""}`);
    });
    return child;
  }

  #endTurn(): void {
    this.#turn?.end();
    this.#turn = null;
  }

  #fail(message: string): void {
    if (!this.#turn) return;
    this.#turn.push({ type: "error", message });
    this.#endTurn();
  }

  send(msg: SendMessage): AsyncIterable<AgentEvent> {
    if (this.#turn) throw new Error("a turn is already running in this session");
    const turn = new EventQueue<AgentEvent>();
    this.#turn = turn;
    try {
      this.#child ??= this.#start();
      this.#child.stdin?.write(userLine(msg));
    } catch (err) {
      this.#fail(
        err instanceof CommandNotFoundError
          ? "Claude Code is not installed. See Settings → Providers."
          : (err as Error).message,
      );
    }
    return turn;
  }

  async interrupt(): Promise<void> {
    const child = this.#child;
    const turn = this.#turn;
    this.#turn = null;
    this.#child = null;
    if (child) await killTree(child);
    turn?.push({ type: "done" });
    turn?.end();
  }

  async close(): Promise<void> {
    await this.interrupt();
  }
}

export interface ClaudeAuthStatus {
  loggedIn: boolean;
  authMethod?: string;
}

/** Reads only the two fields Mnemo needs; the rest (email, org) is ignored and never stored. */
export function parseAuthStatus(stdout: string): ClaudeAuthStatus | null {
  try {
    const raw = JSON.parse(stdout) as { loggedIn?: unknown; authMethod?: unknown };
    if (typeof raw.loggedIn !== "boolean") return null;
    return {
      loggedIn: raw.loggedIn,
      ...(typeof raw.authMethod === "string" ? { authMethod: raw.authMethod } : {}),
    };
  } catch {
    return null;
  }
}

export function createClaudeCodeProvider(): AgentProvider {
  return {
    id: "claude-code",
    capabilities: { vision: true, tools: true, resume: true },
    async detect(): Promise<DetectResult> {
      const v = await runCli(CLAUDE_BIN, ["--version"]);
      if (!v || v.code !== 0) return { available: false, note: "claude CLI not found on PATH" };
      const version = v.stdout.trim().split(/\s/)[0] ?? v.stdout.trim();
      const s = await runCli(CLAUDE_BIN, ["auth", "status", "--json"]);
      const auth = s ? parseAuthStatus(s.stdout) : null;
      if (!auth) return { available: true, version, note: "Login status unknown" };
      if (!auth.loggedIn) return { available: false, version, note: "Not logged in" };
      return {
        available: true,
        version,
        note: auth.authMethod ? `Logged in (${auth.authMethod})` : "Logged in",
      };
    },
    startSession(opts) {
      const promptPath = path.join(path.dirname(opts.mcpConfigPath), SYSTEM_PROMPT_FILE);
      fs.writeFileSync(promptPath, opts.systemPrompt);
      return Promise.resolve(new ClaudeCodeSession(opts, promptPath));
    },
  };
}
