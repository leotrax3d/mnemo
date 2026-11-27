/**
 * OpenAI API (or any OpenAI-compatible endpoint via base URL) with the user's own key. Uses Chat
 * Completions with SSE streaming; tool call arguments arrive in fragments keyed by index.
 */
import {
  NO_TOOLS,
  ToolLoopSession,
  httpError,
  readSse,
  type BackendChunk,
  type BackendRequest,
  type ChatBackend,
  type LoopMessage,
} from "./tool-loop.js";
import type { ApiProviderOptions } from "./anthropic.js";
import type { AgentProvider, DetectResult } from "./types.js";

export const DEFAULT_OPENAI_BASE_URL = "https://api.openai.com/v1";
export const DEFAULT_OPENAI_MODEL = "gpt-5-mini";

type OpenAiMessage =
  | { role: "system" | "user"; content: string }
  | {
      role: "user";
      content: (
        { type: "text"; text: string } | { type: "image_url"; image_url: { url: string } }
      )[];
    }
  | {
      role: "assistant";
      content: string | null;
      tool_calls?: {
        id: string;
        type: "function";
        function: { name: string; arguments: string };
      }[];
    }
  | { role: "tool"; tool_call_id: string; content: string };

interface OpenAiChunk {
  choices?: {
    delta?: {
      content?: string | null;
      refusal?: string | null;
      tool_calls?: {
        index: number;
        id?: string;
        function?: { name?: string; arguments?: string };
      }[];
    };
    finish_reason?: string | null;
  }[];
  usage?: { prompt_tokens?: number; completion_tokens?: number } | null;
  error?: { message?: string };
}

export function toOpenAiMessages(
  system: string,
  messages: readonly LoopMessage[],
): OpenAiMessage[] {
  const out: OpenAiMessage[] = [{ role: "system", content: system }];
  for (const m of messages) {
    if (m.role === "user") {
      if (m.images?.length) {
        out.push({
          role: "user",
          content: [
            ...m.images.map((img) => ({
              type: "image_url" as const,
              image_url: { url: `data:${img.mediaType};base64,${img.data}` },
            })),
            { type: "text" as const, text: m.text },
          ],
        });
      } else out.push({ role: "user", content: m.text });
    } else if (m.role === "assistant") {
      out.push({
        role: "assistant",
        content: m.text || null,
        ...(m.toolCalls.length
          ? {
              tool_calls: m.toolCalls.map((c) => ({
                id: c.id,
                type: "function" as const,
                function: { name: c.name, arguments: JSON.stringify(c.input ?? {}) },
              })),
            }
          : {}),
      });
    } else out.push({ role: "tool", tool_call_id: m.id, content: m.text });
  }
  return out;
}

export class OpenAiBackend implements ChatBackend {
  readonly #key: string;
  readonly #baseUrl: string;
  readonly #fetch: typeof fetch;

  constructor(key: string, baseUrl = DEFAULT_OPENAI_BASE_URL, fetchImpl: typeof fetch = fetch) {
    this.#key = key;
    this.#baseUrl = baseUrl.replace(/\/+$/, "");
    this.#fetch = fetchImpl;
  }

  async *stream(req: BackendRequest): AsyncIterable<BackendChunk> {
    const res = await this.#fetch(`${this.#baseUrl}/chat/completions`, {
      method: "POST",
      signal: req.signal,
      headers: { "content-type": "application/json", authorization: `Bearer ${this.#key}` },
      body: JSON.stringify({
        model: req.model,
        stream: true,
        stream_options: { include_usage: true },
        messages: toOpenAiMessages(req.system, req.messages),
        tools: req.tools.map((t) => ({
          type: "function",
          function: { name: t.name, description: t.description, parameters: t.inputSchema },
        })),
      }),
    });
    if (!res.ok || !res.body) throw await httpError(res, "OpenAI API");
    const calls = new Map<number, { id: string; name: string; args: string }>();
    let finish: string | null | undefined;
    for await (const chunk of readSse<OpenAiChunk>(res.body)) {
      if (chunk.error) throw new Error(`OpenAI API: ${chunk.error.message ?? "error"}`);
      const choice = chunk.choices?.[0];
      const d = choice?.delta;
      if (d?.content) yield { type: "text", delta: d.content };
      if (d?.refusal) yield { type: "refusal" };
      for (const tc of d?.tool_calls ?? []) {
        const cur = calls.get(tc.index) ?? { id: "", name: "", args: "" };
        if (tc.id) cur.id = tc.id;
        if (tc.function?.name) cur.name += tc.function.name;
        if (tc.function?.arguments) cur.args += tc.function.arguments;
        calls.set(tc.index, cur);
      }
      if (choice?.finish_reason) finish = choice.finish_reason;
      if (chunk.usage) {
        yield {
          type: "usage",
          input: chunk.usage.prompt_tokens ?? 0,
          output: chunk.usage.completion_tokens ?? 0,
        };
      }
    }
    if (finish === "length") {
      yield { type: "truncated" };
      return;
    }
    for (const [i, c] of [...calls.entries()].sort((a, b) => a[0] - b[0])) {
      let input: unknown;
      try {
        input = c.args ? JSON.parse(c.args) : {};
      } catch {
        input = c.args;
      }
      yield { type: "tool_call", call: { id: c.id || `call_${i}`, name: c.name, input } };
    }
  }
}

export function createOpenAiProvider(
  o: ApiProviderOptions & { baseUrl: () => string | undefined },
): AgentProvider {
  return {
    id: "openai-api",
    capabilities: { vision: true, tools: true, resume: false },
    detect(): Promise<DetectResult> {
      return Promise.resolve(
        o.apiKey()
          ? { available: true, note: "API key saved on this device" }
          : { available: false, note: "No API key" },
      );
    },
    startSession(opts) {
      const key = o.apiKey();
      if (!key) throw new Error("Add an OpenAI API key first (Settings → Providers).");
      const model = opts.model ?? o.defaultModel() ?? DEFAULT_OPENAI_MODEL;
      return Promise.resolve(
        new ToolLoopSession(
          opts,
          new OpenAiBackend(key, o.baseUrl() ?? DEFAULT_OPENAI_BASE_URL),
          opts.noTools ? NO_TOOLS : o.tools(opts.workspaceDir),
          model,
        ),
      );
    },
  };
}
