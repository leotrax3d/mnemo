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

/**
 * Streams the tutor's explanation of one unit into `onDelta`. Rejects with a one-line error;
 * an aborted signal stops it quietly.
 */
export type TutorFn = (
  input: { itemId: string; direction: DueItem["direction"]; answer?: string | undefined },
  opts: { signal: AbortSignal; onDelta: (delta: string) => void },
) => Promise<void>;

export interface ReviewBackend {
  /** Null when no provider can answer (the Tutor button is hidden). */
  tutor: TutorFn | null;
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
  /** Ingested sources attached to the message. */
  sources?: string[];
}

export interface RendererEnv {
  patch: ItemPatcher;
  /** Object-level settings (e.g. an image occlusion's `mode`); title/tags go elsewhere. */
  patchObject(fields: Record<string, unknown>): Promise<void>;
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
