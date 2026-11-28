import { OBJECT_TYPES, type WorkspaceDto } from "@mnemo/core";
import { FIXTURE_ASSETS, FIXTURE_ASSET_DIR, createInput } from "@mnemo/core/fixtures";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { ASSETS_DIR } from "../storage/assets.js";
import type { AppContext } from "../context.js";

export const DEMO_WORKSPACE_NAME = "Demo";

/** Creates a demo workspace with one object of every type and a few graded cards. */
export function seedDemo(ctx: AppContext): WorkspaceDto {
  const ws = ctx.store.createWorkspace({ name: DEMO_WORKSPACE_NAME, color: "teal" });
  // The image occlusion fixture points at a bundled demo image.
  const assets = path.join(ctx.store.workspaceDir(ws.id), ASSETS_DIR);
  fs.mkdirSync(assets, { recursive: true });
  for (const name of FIXTURE_ASSETS) {
    fs.copyFileSync(fileURLToPath(new URL(name, FIXTURE_ASSET_DIR)), path.join(assets, name));
  }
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
