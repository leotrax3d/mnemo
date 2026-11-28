import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures/index.js";
import { addItems, updateItems } from "./items.js";
import { lintObject } from "./lint.js";
import { boxFromPoints, clampBox, maskStates, newProposals, overlap } from "./occlusion.js";
import { reviewUnits } from "./review.js";
import { ImageOcclusionSchema, type ImageOcclusion } from "./schemas.js";
import { unitText } from "./text.js";

const now = new Date("2026-11-28T10:00:00Z");
const occ = () => ImageOcclusionSchema.parse(fixture("image_occlusion"));

describe("image occlusion masks", () => {
  it("validates geometry, labels and asset names", () => {
    expect(ImageOcclusionSchema.safeParse(fixture("image_occlusion")).success).toBe(true);
    const bad = (patch: Record<string, unknown>, image?: Record<string, unknown>) => {
      const o = fixture("image_occlusion") as { masks: Record<string, unknown>[]; image: object };
      o.masks[0] = { ...o.masks[0], ...patch };
      if (image) o.image = { ...o.image, ...image };
      const res = ImageOcclusionSchema.safeParse(o);
      return res.success
        ? "ok"
        : `${res.error.issues[0]?.path.join(".")}: ${res.error.issues[0]?.message}`;
    };
    expect(bad({ x: 90, w: 20 })).toBe("masks.0.w: x + w over 100");
    expect(bad({ y: 95, h: 10 })).toBe("masks.0.h: y + h over 100");
    expect(bad({ w: 0.1 })).toBe("masks.0.w: too small");
    expect(bad({ x: -1 })).toMatch(/^masks\.0\.x/);
    expect(bad({ label: " " })).toBe("masks.0.label: empty");
    expect(bad({ id: "m2" })).toBe('masks.1.id: duplicate id "m2"');
    expect(bad({}, { asset: "../secret.png" })).toMatch(/^image\.asset: must be an asset file/);
    expect(bad({}, { asset: "x.svg" })).toMatch(/^image\.asset/);
  });

  it("schedules only confirmed masks", () => {
    const o = occ();
    expect(reviewUnits(o).map((u) => u.itemId)).toEqual(["m1", "m2", "m3"]);
    const confirmed = updateItems(o, [{ id: "m4", proposed: false }], now).object;
    expect(reviewUnits(confirmed).map((u) => u.itemId)).toEqual(["m1", "m2", "m3", "m4"]);
  });

  it("hides one or all masks and reveals the target", () => {
    const o = occ();
    const states = (mode: ImageOcclusion["mode"], revealed: boolean) =>
      maskStates({ ...o, mode }, "m2", revealed).map((s) => `${s.mask.id}:${s.state}`);
    expect(states("hide_one", false)).toEqual(["m1:hidden", "m2:target", "m3:hidden"]);
    expect(states("hide_one", true)).toEqual(["m1:hidden", "m2:answer", "m3:hidden"]);
    expect(states("hide_all", false)).toEqual(["m1:covered", "m2:target", "m3:covered"]);
    expect(states("hide_all", true)).toEqual(["m1:covered", "m2:answer", "m3:covered"]);
  });

  it("computes overlap and clamps drawn boxes", () => {
    const a = { x: 0, y: 0, w: 10, h: 10 };
    expect(overlap(a, a)).toBe(1);
    expect(overlap(a, { x: 20, y: 20, w: 5, h: 5 })).toBe(0);
    expect(overlap(a, { x: 5, y: 0, w: 10, h: 10 })).toBeCloseTo(1 / 3, 5);
    expect(boxFromPoints({ x: 50, y: 60 }, { x: 40, y: 20 })).toEqual({
      x: 40,
      y: 20,
      w: 10,
      h: 40,
    });
    expect(clampBox({ x: 95, y: -5, w: 10, h: 0.2 })).toEqual({ x: 90, y: 0, w: 10, h: 1 });
  });

  it("drops proposals that duplicate existing masks", () => {
    const existing = [{ x: 10, y: 10, w: 20, h: 10 }];
    const proposals = [
      { x: 11, y: 10, w: 20, h: 10, label: "dupe" },
      { x: 50, y: 50, w: 10, h: 10, label: "new" },
      { x: 51, y: 50, w: 10, h: 10, label: "dupe of new" },
    ];
    expect(newProposals(existing, proposals).map((p) => p.label)).toEqual(["new"]);
  });

  it("adds masks as items and lints overlaps and duplicates", () => {
    const o = occ();
    const added = addItems(o, [{ label: "Nucleus", x: 29, y: 34, w: 21, h: 27 }], now).object;
    const report = lintObject(added);
    expect(report.findings.map((f) => f.rule)).toEqual(
      expect.arrayContaining(["duplicate", "mask-overlap"]),
    );
    expect(lintObject({ ...o, masks: [] }).findings[0]?.rule).toBe("no-masks");
  });

  it("describes a mask for the tutor", () => {
    expect(unitText(occ(), "m2", "fwd")).toMatchObject({
      answer: "Mitochondrion",
      hint: "Makes ATP",
    });
  });
});
