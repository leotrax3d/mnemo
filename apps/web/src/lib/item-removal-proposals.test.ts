import { describe, expect, it } from "vitest";
import { canPickItems, pickedItemIds, type RemovalProposal } from "./item-removal-proposals";

const update: RemovalProposal = {
  id: "p1",
  kind: "update-items",
  baseRevision: "a".repeat(64),
  ids: ["a", "b", "c"],
  itemCount: 3,
  diff: ["a", "b", "c"].map((id) => ({ id, before: { back: "x" }, after: { back: "y" } })),
};

describe("partial proposal acceptance", () => {
  it("lets the user pick items of multi-item updates and additions only", () => {
    expect(canPickItems(update)).toBe(true);
    expect(canPickItems({ ...update, kind: "add-items" })).toBe(true);
    expect(canPickItems({ ...update, kind: "remove-items" })).toBe(false);
    expect(canPickItems({ ...update, kind: "mindmap-node" })).toBe(false);
    expect(canPickItems({ ...update, diff: update.diff?.slice(0, 1) })).toBe(false);
  });

  it("sends nothing when all items stay picked and the kept ids otherwise", () => {
    expect(pickedItemIds(update, undefined)).toBeUndefined();
    expect(pickedItemIds(update, new Set())).toBeUndefined();
    expect(pickedItemIds(update, new Set(["b"]))).toEqual(["a", "c"]);
    expect(pickedItemIds(update, new Set(["a", "b", "c"]))).toEqual([]);
  });
});
