import type { ImageOcclusion, OcclusionMask } from "./schemas.js";

/**
 * How one mask is drawn on a review card:
 * - `target`: covered and marked as the one asked for
 * - `covered`: covered (hide_all mode, not asked)
 * - `answer`: the asked mask after reveal, outlined with its label
 * - `hidden`: not drawn (hide_one mode, not asked)
 */
export type MaskState = "target" | "covered" | "answer" | "hidden";

/** Draw state of every confirmed mask for a review of `targetId`. Proposed masks are skipped. */
export function maskStates(
  obj: Pick<ImageOcclusion, "mode" | "masks">,
  targetId: string,
  revealed: boolean,
): { mask: OcclusionMask; state: MaskState }[] {
  return obj.masks
    .filter((m) => !m.proposed)
    .map((mask) => {
      if (mask.id === targetId) return { mask, state: revealed ? "answer" : "target" };
      return { mask, state: obj.mode === "hide_all" ? "covered" : "hidden" };
    });
}

type Box = Pick<OcclusionMask, "x" | "y" | "w" | "h">;

/** Intersection over union of two boxes (0-1). Ellipses count as their bounding box. */
export function overlap(a: Box, b: Box): number {
  const ix = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const iy = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  const inter = ix * iy;
  const union = a.w * a.h + b.w * b.h - inter;
  return union > 0 ? inter / union : 0;
}

/** Clamps a drawn box into the image and to a minimum size; rounds to 0.1 %. */
export function clampBox(box: Box, min = 1): Box {
  const r = (n: number) => Math.round(n * 10) / 10;
  const w = Math.min(Math.max(box.w, min), 100);
  const h = Math.min(Math.max(box.h, min), 100);
  const x = Math.min(Math.max(box.x, 0), 100 - w);
  const y = Math.min(Math.max(box.y, 0), 100 - h);
  return { x: r(x), y: r(y), w: r(w), h: r(h) };
}

/** Box from two drag corners in percent (any direction). */
export function boxFromPoints(a: { x: number; y: number }, b: { x: number; y: number }): Box {
  return clampBox({
    x: Math.min(a.x, b.x),
    y: Math.min(a.y, b.y),
    w: Math.abs(a.x - b.x),
    h: Math.abs(a.y - b.y),
  });
}

/**
 * Agent proposals that don't duplicate an existing mask (overlap ≥ 0.6 with one), so asking
 * twice doesn't stack masks.
 */
export function newProposals<T extends Box>(
  existing: readonly Box[],
  proposals: readonly T[],
): T[] {
  const kept: T[] = [];
  for (const p of proposals) {
    if ([...existing, ...kept].some((e) => overlap(e, p) >= 0.6)) continue;
    kept.push(p);
  }
  return kept;
}
