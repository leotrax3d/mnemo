import type { ChangeEvent, ChatEvent, IngestJobEvent } from "@mnemo/core";

/** Everything pushed to `/api/events`: file/object changes, live chat turns and ingest jobs. */
export type ServerEvent =
  | ChangeEvent
  | ChatEvent
  | IngestJobEvent
  | {
      kind: "plugin.event";
      workspaceId: string;
      plugin: string;
      name: string;
      data: unknown;
    };
export type Listener = (event: ServerEvent) => void;

/** Tiny typed pub/sub for change events. Listener errors never break the emitter. */
export class EventBus {
  readonly #listeners = new Set<Listener>();

  on(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  emit(event: ServerEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch {
        // A broken subscriber (e.g. a closed socket) must not affect writers.
      }
    }
  }
}
