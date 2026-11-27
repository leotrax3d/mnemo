import type { AssistantPart, ChatStreamEvent, ToolCallDto } from "@mnemo/core";
import { create } from "zustand";

/** The assistant reply currently streaming in one session (from `chat.*` events). */
export interface LiveTurn {
  turnId: string;
  parts: AssistantPart[];
  tools: Record<string, ToolCallDto>;
  errors: string[];
  running: boolean;
}

interface ChatLiveState {
  turns: Record<string, LiveTurn>;
  start(sessionId: string, turnId: string): void;
  apply(sessionId: string, turnId: string, event: ChatStreamEvent): void;
  finish(sessionId: string, turnId: string): void;
  clear(sessionId: string, turnId?: string): void;
}

const empty = (turnId: string): LiveTurn => ({
  turnId,
  parts: [],
  tools: {},
  errors: [],
  running: true,
});

/** Pure reducer, exported for tests. */
export function applyEvent(turn: LiveTurn, event: ChatStreamEvent): LiveTurn {
  const next: LiveTurn = { ...turn, parts: [...turn.parts], tools: { ...turn.tools } };
  switch (event.type) {
    case "text": {
      const last = next.parts.at(-1);
      if (last?.type === "text")
        next.parts[next.parts.length - 1] = { type: "text", text: last.text + event.delta };
      else next.parts.push({ type: "text", text: event.delta });
      break;
    }
    case "tool_call":
      next.tools[event.id] = { id: event.id, name: event.name, input: event.input };
      next.parts.push({ type: "tool", id: event.id });
      break;
    case "tool_result": {
      const cur = next.tools[event.id] ?? { id: event.id, name: "tool" };
      next.tools[event.id] = {
        ...cur,
        ok: event.ok,
        summary: event.summary,
        ...(event.objectId ? { objectId: event.objectId } : {}),
      };
      break;
    }
    case "error":
      next.errors = [...next.errors, event.message];
      break;
  }
  return next;
}

/** UI-only streaming state; the finished turn is read back from the transcript. */
export const useChatLive = create<ChatLiveState>()((set) => ({
  turns: {},
  start: (sid, turnId) =>
    set((s) =>
      s.turns[sid]?.turnId === turnId ? s : { turns: { ...s.turns, [sid]: empty(turnId) } },
    ),
  apply: (sid, turnId, event) =>
    set((s) => {
      const cur = s.turns[sid]?.turnId === turnId ? s.turns[sid] : empty(turnId);
      return { turns: { ...s.turns, [sid]: applyEvent(cur as LiveTurn, event) } };
    }),
  finish: (sid, turnId) =>
    set((s) => {
      const cur = s.turns[sid];
      if (!cur || cur.turnId !== turnId) return s;
      return { turns: { ...s.turns, [sid]: { ...cur, running: false } } };
    }),
  clear: (sid, turnId) =>
    set((s) => {
      if (!s.turns[sid] || (turnId && s.turns[sid].turnId !== turnId)) return s;
      return { turns: Object.fromEntries(Object.entries(s.turns).filter(([k]) => k !== sid)) };
    }),
}));
