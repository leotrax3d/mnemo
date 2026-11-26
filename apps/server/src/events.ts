import type { ChangeEvent } from "@mnemo/core";

export type Listener = (event: ChangeEvent) => void;

/** Tiny typed pub/sub for change events. Listener errors never break the emitter. */
export class EventBus {
  readonly #listeners = new Set<Listener>();

  on(listener: Listener): () => void {
    this.#listeners.add(listener);
    return () => this.#listeners.delete(listener);
  }

  emit(event: ChangeEvent): void {
    for (const listener of this.#listeners) {
      try {
        listener(event);
      } catch {
        // A broken subscriber (e.g. a closed socket) must not affect writers.
      }
    }
  }
}
