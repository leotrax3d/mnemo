/** Chat sessions + providers: REST bodies, DTOs and live events shared by server and web. */
import { z } from "zod";
import { IdSchema } from "./schemas.js";

export const PROVIDER_IDS = [
  "claude-code",
  "codex",
  "ollama",
  "anthropic-api",
  "openai-api",
] as const;
export type ProviderId = (typeof PROVIDER_IDS)[number];

/** MCP prompts the chat chips may trigger (see packages/mcp/src/prompts.ts). */
export const CHAT_ACTIONS = [
  "make-flashcards",
  "make-mindmap",
  "make-vocab",
  "make-quiz",
  "practice-weak-spots",
  "explain-mistake",
  "expand-node",
] as const;
export type ChatAction = (typeof CHAT_ACTIONS)[number];

/* ------------------------------------------------------------------ bodies */

const ModelName = z.string().trim().min(1).max(120);

export const CreateSessionBody = z.strictObject({
  provider: z.enum(PROVIDER_IDS),
  model: ModelName.optional(),
});
export type CreateSessionBody = z.infer<typeof CreateSessionBody>;

export const UpdateSessionBody = z.strictObject({
  title: z.string().trim().min(1).max(120).optional(),
  model: ModelName.nullable().optional(),
});

export const SendMessageBody = z.strictObject({
  text: z.string().max(20_000),
  /** Display names of attached files (legacy; files are ingested as sources instead). */
  attachments: z.array(z.string().min(1).max(1000)).max(10).optional(),
  /** Ingested sources attached to this message: the agent gets their summary + chunk index. */
  sources: z.array(IdSchema).max(10).optional(),
  /** A chip: renders the MCP prompt and adds `text` as the topic. */
  action: z
    .strictObject({
      name: z.enum(CHAT_ACTIONS),
      args: z.record(z.string(), z.string().max(200)).optional(),
    })
    .optional(),
});
export type SendMessageBody = z.infer<typeof SendMessageBody>;

const ProviderSettingsPatch = z.strictObject({
  /** Empty string or null clears it. */
  model: z.string().trim().max(120).nullable().optional(),
  apiKey: z.string().trim().max(500).nullable().optional(),
  host: z.url().max(300).nullable().optional(),
  baseUrl: z.url().max(300).nullable().optional(),
});

export const UpdateProviderSettingsBody = z.strictObject({
  defaultProvider: z.enum(PROVIDER_IDS).optional(),
  providers: z.partialRecord(z.enum(PROVIDER_IDS), ProviderSettingsPatch).optional(),
});
export type UpdateProviderSettingsBody = z.infer<typeof UpdateProviderSettingsBody>;

/**
 * Tutor request: the server sends only this unit, the learner's answer and the linked source
 * chunk to the provider (no tools, no chat history). Without `provider` the default is used.
 */
export const TutorBody = z.strictObject({
  objectId: IdSchema,
  itemId: IdSchema,
  direction: z.enum(["fwd", "rev"]).default("fwd"),
  /** What the learner answered or how they graded it ("again"). */
  answer: z.string().trim().max(500).optional(),
  provider: z.enum(PROVIDER_IDS).optional(),
  model: ModelName.optional(),
});
export type TutorBody = z.infer<typeof TutorBody>;

/** One NDJSON line of the tutor response stream. */
export type TutorStreamLine =
  { type: "text"; delta: string } | { type: "done" } | { type: "error"; message: string };

export const ProvidersQuery = z.strictObject({
  refresh: z.enum(["0", "1"]).optional(),
});

export const SessionParams = z.object({ wsId: IdSchema, sid: IdSchema });

/* ------------------------------------------------------------------ DTOs */

export interface ProviderStatus {
  id: ProviderId;
  label: string;
  kind: "cli" | "local" | "api-key";
  available: boolean;
  version?: string;
  note?: string;
  /** Suggested + installed models. */
  models: string[];
  /** Configured default model (Settings), else the provider's default. */
  model?: string;
  setup: string[];
  /** API-key providers: whether a key is saved. The key itself is never sent to the UI. */
  hasKey?: boolean;
  host?: string;
  baseUrl?: string;
  capabilities: { vision: boolean; tools: boolean; resume: boolean };
  checkedAt: string;
}

export interface ProvidersDto {
  defaultProvider: ProviderId;
  providers: ProviderStatus[];
}

export interface SessionDto {
  id: string;
  workspaceId: string;
  provider: ProviderId;
  model: string | null;
  title: string;
  createdAt: string;
  updatedAt: string;
  running: boolean;
}

export interface ToolCallDto {
  id: string;
  name: string;
  input?: unknown;
  ok?: boolean;
  /** First line of the tool result. */
  summary?: string;
  /** Object the call created or changed, when known. */
  objectId?: string;
}

export type AssistantPart = { type: "text"; text: string } | { type: "tool"; id: string };

/** Appends a stream event to an ordered part list (merges consecutive text). */
export function appendPart(
  parts: AssistantPart[],
  ev: { type: "text"; delta: string } | { type: "tool"; id: string },
): void {
  if (ev.type === "tool") {
    parts.push(ev);
    return;
  }
  const last = parts.at(-1);
  if (last?.type === "text") last.text += ev.delta;
  else parts.push({ type: "text", text: ev.delta });
}

export type TranscriptEntry =
  | {
      kind: "user";
      id: string;
      at: string;
      text: string;
      attachments?: string[];
      sources?: { id: string; title: string; kind: string }[];
      action?: ChatAction;
    }
  | {
      kind: "assistant";
      id: string;
      at: string;
      text: string;
      tools: ToolCallDto[];
      /** Display order: text runs and tool calls (by id) as they happened. */
      parts?: AssistantPart[];
      error?: string;
      interrupted?: boolean;
      usage?: { input: number; output: number };
    };

export interface SessionDetail {
  session: SessionDto;
  entries: TranscriptEntry[];
}

/** Live stream of one turn, mirrored from the provider's AgentEvents. */
export type ChatStreamEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; ok: boolean; summary: string; objectId?: string }
  | { type: "error"; message: string };

export type ChatEvent =
  | {
      kind: "chat.turn";
      workspaceId: string;
      sessionId: string;
      turnId: string;
      status: "running" | "idle";
      /** Tokens of the finished turn (idle only), when the provider reports them. */
      usage?: { input: number; output: number };
    }
  | {
      kind: "chat.event";
      workspaceId: string;
      sessionId: string;
      turnId: string;
      event: ChatStreamEvent;
    }
  | {
      kind: "chat.session";
      workspaceId: string;
      sessionId: string;
      change: "created" | "updated" | "deleted";
    };

/** Extracts the object id from a compact tool result like `{"ok":true,"id":"abc",...}`. */
export function objectIdFromSummary(summary: string): string | undefined {
  try {
    const v = JSON.parse(summary) as { ok?: unknown; id?: unknown };
    return v.ok === true && typeof v.id === "string" ? v.id : undefined;
  } catch {
    return /"id"\s*:\s*"([A-Za-z0-9_-]{1,40})"/.exec(summary)?.[1];
  }
}
