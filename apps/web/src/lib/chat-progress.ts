import type { ToolCallDto } from "@mnemo/core";
import type { MessageKey } from "@/i18n";
import { isMnemoTool, type AssistantView } from "./chat-view";

export interface AgentProgress {
  label: MessageKey;
  vars?: Record<string, string | number>;
  /** Only one active call shimmers, even when a provider runs several in parallel. */
  activeCallId?: string;
}

const toolLabels: Readonly<Record<string, MessageKey>> = {
  create_deck: "chat.progress.cards",
  create_mindmap: "chat.progress.branches",
  create_vocab: "chat.progress.vocab",
  create_quiz: "chat.progress.quiz",
  create_sheet: "chat.progress.sheet",
  create_animation: "chat.progress.animation",
  create_image_occlusion: "chat.progress.imageExercise",
  create_math_generator: "chat.progress.math",
  lint_object: "chat.progress.check",
  search: "chat.progress.search",
  list_sources: "chat.progress.sources",
  list_objects: "chat.progress.library",
  get_object: "chat.progress.readObject",
  get_weak_items: "chat.progress.findWeakItems",
  add_items: "chat.progress.add",
  update_items: "chat.progress.update",
  update_mindmap_node: "chat.progress.update",
  update_object: "chat.progress.update",
  remove_items: "chat.progress.remove",
};

function toolProgress(call: ToolCallDto): AgentProgress {
  const input =
    call.input && typeof call.input === "object" ? (call.input as Record<string, unknown>) : {};
  const activeCallId = call.id;
  if (
    input.validate_only === true &&
    (call.name.startsWith("create_") || call.name === "add_items")
  )
    return { label: "chat.progress.check", activeCallId };
  if (call.name === "get_source") {
    const chunk = input.chunk;
    if (
      typeof chunk === "number" &&
      Number.isSafeInteger(chunk) &&
      chunk >= 0 &&
      chunk < Number.MAX_SAFE_INTEGER
    )
      return { label: "chat.progress.sourceSection", vars: { n: chunk + 1 }, activeCallId };
    return {
      label:
        typeof input.sourceId === "string" && chunk === undefined
          ? "chat.progress.sourceOutline"
          : "chat.progress.source",
      activeCallId,
    };
  }
  return {
    label: Object.hasOwn(toolLabels, call.name)
      ? (toolLabels[call.name] ?? "chat.working")
      : "chat.progress.tool",
    activeCallId,
  };
}

/** Describe work the stream has actually exposed, without pretending to know model internals. */
export function agentProgress(view: AssistantView): AgentProgress | null {
  if (!view.running) return null;
  for (let index = view.parts.length - 1; index >= 0; index--) {
    const part = view.parts[index];
    const call = part?.type === "tool" ? view.tools[part.id] : undefined;
    if (call && call.ok === undefined && isMnemoTool(call.name)) return toolProgress(call);
  }
  const last = view.parts.at(-1);
  return { label: last?.type === "text" ? "chat.progress.reply" : "chat.working" };
}

export type ToolChipState = "pending" | "complete" | "failed" | "unfinished";

export function toolChipState(call: ToolCallDto, running: boolean): ToolChipState {
  if (call.ok === true) return "complete";
  if (call.ok === false) return "failed";
  return running ? "pending" : "unfinished";
}
