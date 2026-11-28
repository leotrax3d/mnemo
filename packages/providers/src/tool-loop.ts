/**
 * Mnemo's own agent loop for providers that are plain chat APIs (Ollama, Anthropic API, OpenAI
 * API). Tools run in-process through a ToolHost (the server binds it to mnemo-mcp's callTool),
 * and only the one skill routed for each request is added to the system prompt.
 */
import { routeSkill } from "@mnemo/skills";
import { EventQueue, firstLine } from "./process.js";
import { loadSkillBundle } from "./prompts.js";
import type {
  AgentEvent,
  AgentSession,
  HistoryTurn,
  ImageAttachment,
  SendMessage,
  StartSessionOptions,
} from "./types.js";

export interface ToolDefinition {
  name: string;
  description: string;
  inputSchema: Record<string, unknown>;
}

export interface ToolHost {
  definitions: ToolDefinition[];
  discover?(): Promise<ToolDefinition[]>;
  call(name: string, args: unknown): Promise<{ ok: boolean; text: string }>;
}

/** No tools at all (one-shot text answers such as the tutor). */
export const NO_TOOLS: ToolHost = {
  definitions: [],
  call: (name) => Promise.resolve({ ok: false, text: `${name}: no tools in this session` }),
};

export interface LoopToolCall {
  id: string;
  name: string;
  input: unknown;
}

/** Provider-neutral conversation. `raw` keeps the backend's own assistant content (thinking). */
export type LoopMessage =
  | { role: "user"; text: string; images?: ImageAttachment[] }
  | { role: "assistant"; text: string; toolCalls: LoopToolCall[]; raw?: unknown }
  | { role: "tool"; id: string; name: string; text: string; ok: boolean };

export type BackendChunk =
  | { type: "text"; delta: string }
  | { type: "tool_call"; call: LoopToolCall }
  | { type: "usage"; input: number; output: number }
  | { type: "raw"; raw: unknown }
  | { type: "refusal" }
  | { type: "truncated" };

export interface BackendRequest {
  model: string;
  system: string;
  messages: LoopMessage[];
  tools: ToolDefinition[];
  signal: AbortSignal;
}

export interface ChatBackend {
  stream(req: BackendRequest): AsyncIterable<BackendChunk>;
}

export const MAX_TOOL_TURNS = 20;

export function historyToMessages(history: readonly HistoryTurn[] | undefined): LoopMessage[] {
  return (history ?? [])
    .filter((h) => h.text.trim())
    .map((h) =>
      h.role === "user"
        ? { role: "user", text: h.text }
        : { role: "assistant", text: h.text, toolCalls: [] },
    );
}

export class ToolLoopSession implements AgentSession {
  readonly id: string;
  readonly resumeId = undefined;
  readonly #backend: ChatBackend;
  readonly #tools: ToolHost;
  readonly #opts: StartSessionOptions;
  readonly #model: string;
  readonly #messages: LoopMessage[];
  #abort: AbortController | null = null;

  constructor(opts: StartSessionOptions, backend: ChatBackend, tools: ToolHost, model: string) {
    this.id = opts.sessionId;
    this.#opts = opts;
    this.#backend = backend;
    this.#tools = tools;
    this.#model = model;
    this.#messages = historyToMessages(opts.history);
  }

  /** System prompt + the one skill that matches this request (none for plain chat). */
  #system(msg: SendMessage): string {
    if (this.#opts.noTools) return this.#opts.systemPrompt;
    const bundle = loadSkillBundle();
    const skill = routeSkill(bundle.skills, { action: msg.action, text: msg.text });
    return skill ? `${this.#opts.systemPrompt}\n\n${skill.body}` : this.#opts.systemPrompt;
  }

  send(msg: SendMessage): AsyncIterable<AgentEvent> {
    if (this.#abort) throw new Error("a turn is already running in this session");
    const out = new EventQueue<AgentEvent>();
    const abort = new AbortController();
    this.#abort = abort;
    const text = msg.attachments?.length
      ? `${msg.text}\n\nAttached files:\n${msg.attachments.map((a) => `- ${a}`).join("\n")}`
      : msg.text;
    this.#messages.push({
      role: "user",
      text,
      ...(msg.images?.length ? { images: msg.images } : {}),
    });
    void this.#run(this.#system(msg), abort, out).finally(() => {
      if (this.#abort === abort) this.#abort = null;
      out.end();
    });
    return out;
  }

  async #run(system: string, abort: AbortController, out: EventQueue<AgentEvent>): Promise<void> {
    const usage = { input: 0, output: 0 };
    try {
      const tools = [...this.#tools.definitions, ...((await this.#tools.discover?.()) ?? [])];
      for (let turn = 0; turn < MAX_TOOL_TURNS; turn++) {
        let text = "";
        let raw: unknown;
        const calls: LoopToolCall[] = [];
        for await (const chunk of this.#backend.stream({
          model: this.#model,
          system,
          messages: this.#messages,
          tools,
          signal: abort.signal,
        })) {
          if (abort.signal.aborted) break;
          switch (chunk.type) {
            case "text":
              text += chunk.delta;
              out.push({ type: "text", delta: chunk.delta });
              break;
            case "tool_call":
              calls.push(chunk.call);
              break;
            case "usage":
              usage.input += chunk.input;
              usage.output += chunk.output;
              break;
            case "raw":
              raw = chunk.raw;
              break;
            case "refusal":
              out.push({ type: "error", message: "The model declined this request." });
              break;
            case "truncated":
              out.push({ type: "error", message: "The reply hit the output limit." });
              break;
          }
        }
        if (abort.signal.aborted) break;
        this.#messages.push({
          role: "assistant",
          text,
          toolCalls: calls,
          ...(raw !== undefined ? { raw } : {}),
        });
        if (calls.length === 0) break;
        for (const call of calls) {
          if (abort.signal.aborted) break;
          out.push({ type: "tool_call", id: call.id, name: call.name, input: call.input });
          let result: { ok: boolean; text: string };
          try {
            result = await this.#tools.call(call.name, call.input);
          } catch (err) {
            result = { ok: false, text: firstLine((err as Error).message) };
          }
          out.push({
            type: "tool_result",
            id: call.id,
            ok: result.ok,
            summary: firstLine(result.text),
          });
          this.#messages.push({ role: "tool", id: call.id, name: call.name, ...result });
        }
        if (turn === MAX_TOOL_TURNS - 1) {
          out.push({ type: "error", message: `Stopped after ${MAX_TOOL_TURNS} tool rounds.` });
        }
      }
    } catch (err) {
      if (!abort.signal.aborted)
        out.push({ type: "error", message: firstLine((err as Error).message) });
    }
    this.#repair();
    out.push({ type: "done", usage });
  }

  /**
   * After an interrupt the history may end with tool calls that have no results; APIs reject
   * that, so the dangling calls get an "interrupted" result.
   */
  #repair(): void {
    const answered = new Set(this.#messages.flatMap((m) => (m.role === "tool" ? [m.id] : [])));
    const last = this.#messages.at(-1);
    if (last?.role === "assistant" || last?.role === "tool") {
      for (let i = this.#messages.length - 1; i >= 0; i--) {
        const m = this.#messages[i];
        if (m?.role !== "assistant") continue;
        for (const c of m.toolCalls) {
          if (!answered.has(c.id)) {
            this.#messages.push({
              role: "tool",
              id: c.id,
              name: c.name,
              text: "interrupted",
              ok: false,
            });
          }
        }
        break;
      }
    }
  }

  interrupt(): Promise<void> {
    this.#abort?.abort();
    return Promise.resolve();
  }

  close(): Promise<void> {
    return this.interrupt();
  }
}

/* ------------------------------------------------------------------ streaming helpers */

/** Reads a fetch body as text lines (NDJSON and SSE). */
export async function* readLines(body: ReadableStream<Uint8Array>): AsyncIterable<string> {
  const decoder = new TextDecoder();
  let buf = "";
  for await (const chunk of body as unknown as AsyncIterable<Uint8Array>) {
    buf += decoder.decode(chunk, { stream: true });
    let nl: number;
    while ((nl = buf.indexOf("\n")) >= 0) {
      const line = buf.slice(0, nl).replace(/\r$/, "");
      buf = buf.slice(nl + 1);
      yield line;
    }
  }
  buf += decoder.decode();
  if (buf) yield buf;
}

/** Parses SSE `data:` payloads as JSON; stops at `[DONE]`. */
export async function* readSse<T>(body: ReadableStream<Uint8Array>): AsyncIterable<T> {
  for await (const line of readLines(body)) {
    if (!line.startsWith("data:")) continue;
    const data = line.slice(5).trim();
    if (data === "[DONE]") return;
    if (!data) continue;
    try {
      yield JSON.parse(data) as T;
    } catch {
      // keep-alive or partial noise
    }
  }
}

export async function httpError(res: Response, what: string): Promise<Error> {
  let detail = "";
  try {
    const body = (await res.json()) as { error?: string | { message?: string } };
    detail = typeof body.error === "string" ? body.error : (body.error?.message ?? "");
  } catch {
    // no JSON body
  }
  return new Error(`${what}: HTTP ${res.status}${detail ? ` ${firstLine(detail, 200)}` : ""}`);
}
