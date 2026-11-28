import type { AssistantPart, ToolCallDto, TranscriptEntry } from "@mnemo/core";
import type { LiveTurn } from "@/stores/chat-live";

const MNEMO_TOOLS = new Set([
  "list_objects",
  "get_object",
  "create_deck",
  "create_vocab",
  "create_mindmap",
  "create_sheet",
  "create_quiz",
  "create_animation",
  "create_image_occlusion",
  "create_math_generator",
  "add_items",
  "update_items",
  "remove_items",
  "update_mindmap_node",
  "update_object",
  "lint_object",
  "list_sources",
  "get_source",
  "get_weak_items",
  "search",
]);

/** Provider tools outside Mnemo stay out of the learning transcript. */
export function isMnemoTool(name: string): boolean {
  return MNEMO_TOOLS.has(name) || /^plugin_[a-z0-9_-]+_[a-f0-9]{12}$/.test(name);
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
