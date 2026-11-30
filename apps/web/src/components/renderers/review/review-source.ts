import type { DueItem, Grade, LearningObject } from "@mnemo/core";
import type { ReviewBackend } from "../env";
import { unitFace, type UnitFace } from "./unit-face";

/** One card of a review session (a unit of a deck or vocab object). */
export interface QueueUnit extends DueItem {
  /** Set in mixed sessions; one-object sessions leave it out. */
  workspaceId?: string;
  objectTitle: string;
  face: UnitFace;
  /** Unique within the session (a unit graded "Again" comes back with a new key). */
  key: string;
}

export type UnitTutor = (
  unit: QueueUnit,
  answer: string | undefined,
  opts: { signal: AbortSignal; onDelta: (delta: string) => void },
) => Promise<void>;

/** Where a review session gets its cards and sends its grades. */
export interface ReviewSource {
  load(): Promise<QueueUnit[]>;
  grade(unit: QueueUnit, input: { grade: Grade; durationMs: number }): Promise<void>;
  /** A fixed plan keeps exactly the units selected for its time budget. */
  repeatMisses?: false;
  /** Null when no provider can answer. */
  tutor: UnitTutor | null;
}

/** Turns due items into session units, dropping items that no longer exist. */
export function toUnits(
  items: (DueItem & { workspaceId?: string })[],
  objectOf: (item: DueItem & { workspaceId?: string }) => LearningObject | undefined,
): QueueUnit[] {
  return items.flatMap((u): QueueUnit[] => {
    const obj = objectOf(u);
    const face = obj && unitFace(obj, u.itemId, u.direction);
    return obj && face
      ? [{ ...u, objectTitle: obj.title, face, key: `${u.objectId}:${u.itemId}:${u.direction}:0` }]
      : [];
  });
}

/** Session over one object's due queue (deck "Study N due", vocab review). */
export function objectSource(object: LearningObject, backend: ReviewBackend): ReviewSource {
  const tutor = backend.tutor;
  return {
    async load() {
      return toUnits(await backend.queue(), () => object);
    },
    grade(unit, input) {
      return backend.grade({ itemId: unit.itemId, direction: unit.direction, ...input });
    },
    tutor: tutor
      ? (unit, answer, opts) =>
          tutor({ itemId: unit.itemId, direction: unit.direction, answer }, opts)
      : null,
  };
}
