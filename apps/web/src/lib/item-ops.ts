import { addItems, newId, removeItems, updateItems, type LearningObject } from "@mnemo/core";

/** New items get their ID on the client, so optimistic and server copies agree. */
export function withIds(items: readonly Record<string, unknown>[]): Record<string, unknown>[] {
  return items.map((item) => (typeof item.id === "string" ? item : { id: newId(), ...item }));
}

/** The same pure item operations the server runs (validates and throws one-line errors). */
export const applyOps = {
  add: (o: LearningObject, items: readonly unknown[], position?: number) =>
    addItems(o, items, new Date(), position),
  update: (o: LearningObject, items: readonly unknown[]) => updateItems(o, items, new Date()),
  remove: (o: LearningObject, ids: readonly string[]) => removeItems(o, ids, new Date()),
};
