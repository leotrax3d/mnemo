import { OBJECT_TYPES, type WorkspaceDto } from "@mnemo/core";
import { createInput } from "@mnemo/core/fixtures";
import type { AppContext } from "../context.js";

export const DEMO_WORKSPACE_NAME = "Demo";

/** Creates a demo workspace with one object of every type and a few graded cards. */
export function seedDemo(ctx: AppContext): WorkspaceDto {
  const ws = ctx.store.createWorkspace({ name: DEMO_WORKSPACE_NAME, color: "teal" });
  for (const type of OBJECT_TYPES) {
    // Demo data has no real sources behind it.
    ctx.store.createObject(ws.id, { ...createInput(type), sourceRefs: [] });
  }
  const deck = ctx.store.listObjects(ws.id, "deck")[0];
  if (deck) {
    const queue = ctx.reviews.due(ws.id, { limit: 3, newLimit: 3, objectId: deck.id });
    const grades = ["good", "easy", "again"] as const;
    queue.items.forEach((item, i) => {
      ctx.reviews.record(ws.id, {
        ...item,
        grade: grades[i % grades.length] ?? "good",
        durationMs: 4000,
      });
    });
  }
  return ws;
}
