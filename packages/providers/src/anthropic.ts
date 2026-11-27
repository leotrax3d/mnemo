/**
 * Anthropic API with the user's own key (stored locally by the server, sent only to Anthropic).
 * Streams with the official SDK; the assistant content (incl. thinking blocks) is passed back
 * unchanged on the next request, as the API requires within a tool loop.
 */
import Anthropic from "@anthropic-ai/sdk";
import {
  NO_TOOLS,
  ToolLoopSession,
  type BackendChunk,
  type BackendRequest,
  type ChatBackend,
  type LoopMessage,
  type ToolHost,
} from "./tool-loop.js";
import type { AgentProvider, DetectResult } from "./types.js";

type Beta = Anthropic.Beta.Messages.BetaMessageParam;
type BetaBlock = Anthropic.Beta.Messages.BetaContentBlockParam;

export const DEFAULT_ANTHROPIC_MODEL = "claude-opus-5-5";
/** Models that take the server-side refusal fallback (`fallbacks: "default"`). */
const FALLBACK_MODELS = new Set([
  "claude-fable-5-2",
  "claude-fable-5-1",
  "claude-opus-5-5",
  "claude-opus-5",
  "claude-sonnet-5-5",
]);
const FALLBACK_BETA = "server-side-fallback-2026-07-01";

export function toAnthropicMessages(messages: readonly LoopMessage[]): Beta[] {
  const out: Beta[] = [];
  for (const m of messages) {
    if (m.role === "user") {
      out.push({
        role: "user",
        content: [
          ...(m.images ?? []).map((img) => ({
            type: "image" as const,
            source: { type: "base64" as const, media_type: img.mediaType, data: img.data },
          })),
          { type: "text", text: m.text },
        ],
      });
    } else if (m.role === "assistant") {
      const content: BetaBlock[] = Array.isArray(m.raw)
        ? (m.raw as BetaBlock[])
        : [
            ...(m.text ? [{ type: "text" as const, text: m.text }] : []),
            ...m.toolCalls.map((c) => ({
              type: "tool_use" as const,
              id: c.id,
              name: c.name,
              input: (c.input ?? {}) as Record<string, unknown>,
            })),
          ];
      if (content.length) out.push({ role: "assistant", content });
    } else {
      const block: BetaBlock = {
        type: "tool_result",
        tool_use_id: m.id,
        content: m.text,
        ...(m.ok ? {} : { is_error: true }),
      };
      const prev = out.at(-1);
      // All results of one assistant turn go back in a single user message.
      if (
        prev?.role === "user" &&
        Array.isArray(prev.content) &&
        prev.content.every((b) => b.type === "tool_result")
      ) {
        prev.content.push(block);
      } else out.push({ role: "user", content: [block] });
    }
  }
  return out;
}

export class AnthropicBackend implements ChatBackend {
  readonly #client: Anthropic;

  constructor(apiKey: string) {
    this.#client = new Anthropic({ apiKey });
  }

  async *stream(req: BackendRequest): AsyncIterable<BackendChunk> {
    const fallback = FALLBACK_MODELS.has(req.model);
    const stream = this.#client.beta.messages.stream(
      {
        model: req.model,
        max_tokens: 32000,
        system: req.system,
        messages: toAnthropicMessages(req.messages),
        tools: req.tools.map((t) => ({
          name: t.name,
          description: t.description,
          input_schema: t.inputSchema as Anthropic.Beta.Messages.BetaTool.InputSchema,
          eager_input_streaming: true,
        })),
        cache_control: { type: "ephemeral" },
        output_config: { effort: "medium" },
        ...(fallback ? { betas: [FALLBACK_BETA], fallbacks: "default" as const } : {}),
      },
      { signal: req.signal },
    );
    for await (const event of stream) {
      if (event.type === "content_block_delta" && event.delta.type === "text_delta") {
        yield { type: "text", delta: event.delta.text };
      }
    }
    const msg = await stream.finalMessage();
    const u = msg.usage;
    yield {
      type: "usage",
      input:
        u.input_tokens + (u.cache_read_input_tokens ?? 0) + (u.cache_creation_input_tokens ?? 0),
      output: u.output_tokens,
    };
    if (msg.stop_reason === "refusal") {
      yield { type: "refusal" };
      return;
    }
    if (msg.stop_reason === "max_tokens") {
      // A truncated tool input must not run.
      yield { type: "truncated" };
      return;
    }
    yield { type: "raw", raw: msg.content };
    for (const block of msg.content) {
      if (block.type === "tool_use") {
        yield { type: "tool_call", call: { id: block.id, name: block.name, input: block.input } };
      }
    }
  }
}

export interface ApiProviderOptions {
  apiKey: () => string | undefined;
  defaultModel: () => string | undefined;
  tools: (workspaceDir: string) => ToolHost;
}

export function createAnthropicProvider(o: ApiProviderOptions): AgentProvider {
  return {
    id: "anthropic-api",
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
      if (!key) throw new Error("Add an Anthropic API key first (Settings → Providers).");
      const model = opts.model ?? o.defaultModel() ?? DEFAULT_ANTHROPIC_MODEL;
      return Promise.resolve(
        new ToolLoopSession(
          opts,
          new AnthropicBackend(key),
          opts.noTools ? NO_TOOLS : o.tools(opts.workspaceDir),
          model,
        ),
      );
    },
  };
}
