import type { AssistantPart, ToolCallDto, TranscriptEntry } from "@mnemo/core";
import type { LiveTurn } from "@/stores/chat-live";

/** Tools of the agent itself (Claude Code's Read/Skill etc.) stay out of the chat. */
export function isMnemoTool(name: string): boolean {
  return /^[a-z_]+$/.test(name);
}

export interface AssistantView {
  parts: AssistantPart[];
  tools: Record<string, ToolCallDto>;
  errors: string[];
  interrupted?: boolean;
  running?: boolean;
}

/** Saved transcript entry → the same shape the live stream renders. */
export function viewFromEntry(e: Extract<TranscriptEntry, { kind: "assistant" }>): AssistantView {
  const tools = Object.fromEntries(e.tools.map((c) => [c.id, c]));
  const parts: AssistantPart[] = e.parts ?? [
    ...(e.text ? [{ type: "text" as const, text: e.text }] : []),
    ...e.tools.map((c) => ({ type: "tool" as const, id: c.id })),
  ];
  return {
    parts,
    tools,
    errors: e.error ? [e.error] : [],
    ...(e.interrupted ? { interrupted: true } : {}),
  };
}

export function viewFromLive(l: LiveTurn): AssistantView {
  return { parts: l.parts, tools: l.tools, errors: l.errors, running: l.running };
}
