import type { SceneElement } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { arrowPoints, boundaryPoint, toView } from "./scene";

const rect = {
  kind: "shape",
  id: "a",
  shape: "rect",
  x: 20,
  y: 50,
  w: 10,
  h: 20,
  tone: "default",
} as const;
const circle = { ...rect, id: "b", shape: "circle", x: 80 } as const;

describe("scene geometry", () => {
  it("scales 0-100 coordinates to the aspect", () => {
    expect(toView({ x: 50, y: 50 }, "16:9")).toEqual({ x: 80, y: 45 });
    expect(toView({ x: 100, y: 100 }, "1:1")).toEqual({ x: 100, y: 100 });
  });

  it("clips a ray at a rectangle edge", () => {
    const p = boundaryPoint(rect, { x: 100, y: 50 }, "1:1");
    expect(p).toEqual({ x: 25, y: 50 });
  });

  it("clips a ray at a circle outline", () => {
    const p = boundaryPoint(circle, { x: 0, y: 50 }, "1:1");
    expect(p.x).toBeCloseTo(75);
  });

  it("connects shapes and free points", () => {
    const elements: SceneElement[] = [
      rect,
      circle,
      { kind: "arrow", id: "x", from: "a", to: "b", tone: "default" },
    ];
    const arrow = elements[2] as Extract<SceneElement, { kind: "arrow" }>;
    const pts = arrowPoints(arrow, elements, "1:1");
    expect(pts?.from.x).toBeCloseTo(25);
    expect(pts?.to.x).toBeCloseTo(75);
    expect(
      arrowPoints({ ...arrow, from: { x: 0, y: 0 }, to: "missing" }, elements, "1:1"),
    ).toBeNull();
  });
});
