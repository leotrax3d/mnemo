/** Provider contract (CLAUDE.md → Providers). */

import type { ProviderId } from "@mnemo/core";

export { PROVIDER_IDS, type ProviderId } from "@mnemo/core";

export interface DetectResult {
  available: boolean;
  version?: string;
  /** One line for the UI: why it isn't available, or which account kind is used. */
  note?: string;
  /** Models the provider reports (Ollama), if any. */
  models?: string[];
}

export interface ProviderCapabilities {
  vision: boolean;
  tools: boolean;
  /** Can continue a conversation after the process/session ended. */
  resume: boolean;
}

export interface HistoryTurn {
  role: "user" | "assistant";
  text: string;
}

export interface StartSessionOptions {
  /** Mnemo session id (becomes `AgentSession.id`). */
  sessionId: string;
  workspaceDir: string;
  mcpConfigPath: string;
  systemPrompt: string;
  model?: string | undefined;
  resumeId?: string | undefined;
  /**
   * Earlier turns as plain text, for providers without native resume (Mnemo's own tool loop).
   * CLI providers ignore it and use `resumeId`.
   */
  history?: HistoryTurn[] | undefined;
  /**
   * One-shot text answer without any tools, MCP server or skills (tutor). `systemPrompt`
   * replaces the provider's default prompt where possible, and nothing is persisted.
   */
  noTools?: boolean | undefined;
}

/** An inline image for vision requests (scanned pages, photos), base64 without a data: prefix. */
export interface ImageAttachment {
  mediaType: "image/png" | "image/jpeg";
  data: string;
}

export interface SendMessage {
  text: string;
  attachments?: string[] | undefined;
  /** Inline images (vision). Only sent to providers with `capabilities.vision`. */
  images?: ImageAttachment[] | undefined;
  /** UI action (MCP prompt / skill name), used to route the skill for the internal loop. */
  action?: string | undefined;
}

export type AgentEvent =
  | { type: "text"; delta: string }
  | { type: "tool_call"; id: string; name: string; input: unknown }
  | { type: "tool_result"; id: string; ok: boolean; summary: string }
  | { type: "done"; usage?: { input: number; output: number } }
  | { type: "error"; message: string };

export interface AgentSession {
  /** Mnemo-side session id. */
  id: string;
  /** Provider-native id to resume later (Claude session id, Codex thread id), once known. */
  readonly resumeId: string | undefined;
  send(msg: SendMessage): AsyncIterable<AgentEvent>;
  interrupt(): Promise<void>;
  close(): Promise<void>;
}

export interface AgentProvider {
  id: ProviderId;
  detect(): Promise<DetectResult>;
  capabilities: ProviderCapabilities;
  startSession(opts: StartSessionOptions): Promise<AgentSession>;
}

/** Name of the Mnemo MCP server in generated configs; Claude Code prefixes tools with it. */
export const MCP_SERVER_NAME = "mnemo";
export const MCP_TOOL_PREFIX = `mcp__${MCP_SERVER_NAME}__`;

/** Shape of the generated MCP config file (Claude Code `--mcp-config` format). */
export interface McpConfigFile {
  mcpServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
}
