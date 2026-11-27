import type { Scene, SceneElement } from "@mnemo/core";

/** Scene coordinates are 0-100 on both axes; the view box keeps the aspect ratio. */
export const ASPECT_SIZE: Record<Scene["aspect"], { w: number; h: number }> = {
  "16:9": { w: 160, h: 90 },
  "4:3": { w: 120, h: 90 },
  "1:1": { w: 100, h: 100 },
};

export interface Pt {
  x: number;
  y: number;
}

type Shape = Extract<SceneElement, { kind: "shape" }>;

/** Scales a 0-100 point into view-box units. */
export function toView(p: Pt, aspect: Scene["aspect"]): Pt {
  const s = ASPECT_SIZE[aspect];
  return { x: (p.x / 100) * s.w, y: (p.y / 100) * s.h };
}

/** Shape box in view units; `x`/`y` are the shape's center. */
export function shapeBox(el: Shape, aspect: Scene["aspect"]) {
  const s = ASPECT_SIZE[aspect];
  const c = toView(el, aspect);
  const w = (el.w / 100) * s.w;
  const h = (el.h / 100) * s.h;
  return { cx: c.x, cy: c.y, w, h };
}

/** Point where the ray from the shape's center towards `toward` leaves its outline. */
export function boundaryPoint(el: Shape, toward: Pt, aspect: Scene["aspect"]): Pt {
  const { cx, cy, w, h } = shapeBox(el, aspect);
  const dx = toward.x - cx;
  const dy = toward.y - cy;
  if (dx === 0 && dy === 0) return { x: cx, y: cy };
  const rx = w / 2;
  const ry = h / 2;
  let t: number;
  if (el.shape === "rect") {
    t = Math.min(dx ? rx / Math.abs(dx) : Infinity, dy ? ry / Math.abs(dy) : Infinity);
  } else if (el.shape === "diamond") {
    t = 1 / (Math.abs(dx) / rx + Math.abs(dy) / ry);
  } else {
    const r = el.shape === "circle" ? Math.min(rx, ry) : null;
    const ax = r ?? rx;
    const ay = r ?? ry;
    t = 1 / Math.sqrt((dx * dx) / (ax * ax) + (dy * dy) / (ay * ay));
  }
  return { x: cx + dx * t, y: cy + dy * t };
}

/** Arrow end points in view units, clipped to the shapes they connect. */
export function arrowPoints(
  el: Extract<SceneElement, { kind: "arrow" }>,
  elements: readonly SceneElement[],
  aspect: Scene["aspect"],
): { from: Pt; to: Pt } | null {
  const byId = new Map(elements.map((e) => [e.id, e]));
  const center = (ref: (typeof el)["from"]): Pt | null => {
    if (typeof ref !== "string") return toView(ref, aspect);
    const target = byId.get(ref);
    if (!target || target.kind === "arrow") return null;
    return toView(target, aspect);
  };
  const a = center(el.from);
  const b = center(el.to);
  if (!a || !b) return null;
  const clip = (ref: (typeof el)["from"], p: Pt, other: Pt): Pt => {
    const target = typeof ref === "string" ? byId.get(ref) : undefined;
    return target?.kind === "shape" ? boundaryPoint(target, other, aspect) : p;
  };
  return { from: clip(el.from, a, b), to: clip(el.to, b, a) };
}
