/**
 * Ollama: local models, no account. Mnemo runs the tool loop (tool-loop.ts) against `/api/chat`
 * with streaming NDJSON. Models without the "tools" capability are rejected with a clear hint.
 */
import { nanoid } from "nanoid";
import {
  NO_TOOLS,
  ToolLoopSession,
  httpError,
  readLines,
  type BackendChunk,
  type BackendRequest,
  type ChatBackend,
  type LoopMessage,
  type ToolHost,
} from "./tool-loop.js";
import type { AgentProvider, DetectResult } from "./types.js";

export const DEFAULT_OLLAMA_HOST = "http://127.0.0.1:11434";

interface OllamaMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: { function: { name: string; arguments: unknown } }[];
  tool_name?: string;
  /** Base64 images (vision models). */
  images?: string[];
}

interface OllamaChunk {
  message?: OllamaMessage;
  done?: boolean;
  prompt_eval_count?: number;
  eval_count?: number;
  error?: string;
}

export function toOllamaMessages(
  system: string,
  messages: readonly LoopMessage[],
): OllamaMessage[] {
  const out: OllamaMessage[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user")
      out.push({
        role: "user",
        content: m.text,
        ...(m.images?.length ? { images: m.images.map((i) => i.data) } : {}),
      });
    else if (m.role === "assistant") {
      out.push({
        role: "assistant",
        content: m.text,
        ...(m.toolCalls.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                function: { name: c.name, arguments: c.input },
              })),
            }
          : {}),
      });
    } else out.push({ role: "tool", content: m.text, tool_name: m.name });
  }
  return out;
}

function parseArgs(args: unknown): unknown {
  if (typeof args !== "string") return args ?? {};
  try {
    return JSON.parse(args);
  } catch {
    return args;
  }
}

export class OllamaBackend implements ChatBackend {
  readonly #host: string;
  readonly #fetch: typeof fetch;

  constructor(host: string, fetchImpl: typeof fetch = fetch) {
    this.#host = host.replace(/\/+$/, "");
    this.#fetch = fetchImpl;
  }

  async *stream(req: BackendRequest): AsyncIterable<BackendChunk> {
    const res = await this.#fetch(`${this.#host}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: req.signal,
      body: JSON.stringify({
        model: req.model,
        messages: toOllamaMessages(req.system, req.messages),
        tools: req.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.inputSchema },
        })),
        stream: true,
        // Tool definitions + skill need more than Ollama's small default context.
        options: { num_ctx: 16384 },
      }),
    });
    if (!res.ok || !res.body) throw await httpError(res, "Ollama");
    for await (const line of readLines(res.body)) {
      if (!line.trim()) continue;
      let chunk: OllamaChunk;
      try {
        chunk = JSON.parse(line) as OllamaChunk;
      } catch {
        continue;
      }
      if (chunk.error) throw new Error(`Ollama: ${chunk.error}`);
      if (chunk.message?.content) yield { type: "text", delta: chunk.message.content };
      for (const c of chunk.message?.tool_calls ?? []) {
        yield {
          type: "tool_call",
          call: { id: nanoid(8), name: c.function.name, input: parseArgs(c.function.arguments) },
        };
      }
      if (chunk.done) {
        yield { type: "usage", input: chunk.prompt_eval_count ?? 0, output: chunk.eval_count ?? 0 };
      }
    }
  }
}

/** Throws a one-line, actionable error when the model is missing or can't call tools. */
export async function checkOllamaModel(
  host: string,
  model: string,
  fetchImpl: typeof fetch = fetch,
  needTools = true,
): Promise<void> {
  let res: Response;
  try {
    res = await fetchImpl(`${host.replace(/\/+$/, "")}/api/show`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ model }),
    });
  } catch {
    throw new Error(`Ollama is not running at ${host}. Start it with "ollama serve".`);
  }
  if (res.status === 404)
    throw new Error(`Ollama model "${model}" is not installed. Run "ollama pull ${model}".`);
  if (!res.ok) throw await httpError(res, "Ollama");
  const info = (await res.json()) as { capabilities?: string[] };
  if (needTools && info.capabilities && !info.capabilities.includes("tools")) {
    throw new Error(
      `Ollama model "${model}" can't call tools, so it can't create learning objects. Pick a tools-capable model (e.g. qwen3, llama3.1).`,
    );
  }
}

export interface OllamaProviderOptions {
  host: () => string;
  defaultModel: () => string | undefined;
  tools: (workspaceDir: string) => ToolHost;
  fetch?: typeof fetch;
}

export function createOllamaProvider(o: OllamaProviderOptions): AgentProvider {
  const f = o.fetch ?? fetch;
  return {
    id: "ollama",
    capabilities: { vision: false, tools: true, resume: false },
    async detect(): Promise<DetectResult> {
      const host = o.host();
      try {
        const v = await f(`${host}/api/version`, { signal: AbortSignal.timeout(3000) });
        const version = v.ok ? ((await v.json()) as { version?: string }).version : undefined;
        const t = await f(`${host}/api/tags`, { signal: AbortSignal.timeout(3000) });
        const models = t.ok
          ? (((await t.json()) as { models?: { name: string }[] }).models?.map((m) => m.name) ?? [])
          : [];
        return {
          available: models.length > 0,
          ...(version ? { version } : {}),
          models,
          note: models.length ? `${models.length} models installed` : "No models installed",
        };
      } catch {
        return { available: false, note: `Not running at ${host}` };
      }
    },
    async startSession(opts) {
      const model = opts.model ?? o.defaultModel();
      if (!model) throw new Error("Pick an Ollama model first (Settings → Providers).");
      await checkOllamaModel(o.host(), model, f, !opts.noTools);
      return new ToolLoopSession(
        opts,
        new OllamaBackend(o.host(), f),
        opts.noTools ? NO_TOOLS : o.tools(opts.workspaceDir),
        model,
      );
    },
  };
}
