import type { ChatAction, DueItem, Grade, UnitState } from "@mnemo/core";
import { createContext, useContext } from "react";

/** A new or changed item. New items may omit `id`; mind-map nodes carry a `parentId`. */
export type ItemInput = Record<string, unknown>;
export type ItemPatch = { id: string } & Record<string, unknown>;

/** Every edit a renderer makes goes through these three item patches. */
export interface ItemPatcher {
  /** Returns the new item IDs. */
  add(items: ItemInput[], position?: number): Promise<string[]>;
  update(items: ItemPatch[]): Promise<void>;
  remove(ids: string[]): Promise<void>;
}

export interface ReviewBackend {
  /** Stored schedules of this object's units (undefined while loading). */
  states: UnitState[] | undefined;
  /** Due and new units of this object, due first. */
  queue(): Promise<DueItem[]>;
  grade(input: {
    itemId: string;
    direction: DueItem["direction"];
    grade: Grade;
    durationMs?: number;
  }): Promise<void>;
}

/** A scoped request to the active agent: an MCP prompt plus a short topic text. */
export interface AgentRequest {
  text: string;
  action?: ChatAction;
  args?: Record<string, string>;
}

export interface RendererEnv {
  patch: ItemPatcher;
  review: ReviewBackend;
  /** Null when no agent can take requests (the buttons are hidden). */
  ask: ((req: AgentRequest) => Promise<boolean>) | null;
}

export const RendererEnvContext = createContext<RendererEnv | null>(null);

export function useRendererEnv(): RendererEnv {
  const env = useContext(RendererEnvContext);
  if (!env) throw new Error("useRendererEnv must be used inside <RendererEnvContext>");
  return env;
}
