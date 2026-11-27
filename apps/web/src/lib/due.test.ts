import type { UnitState } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { countDue, dueInfo, dueLabelParts } from "./due";

const now = new Date("2026-11-27T12:00:00Z");
const states: UnitState[] = [
  { itemId: "a", direction: "fwd", due: "2026-11-27T10:00:00Z", phase: "review" },
  { itemId: "b", direction: "fwd", due: "2026-11-29T12:00:00Z", phase: "review" },
  { itemId: "b", direction: "rev", due: "2026-12-04T12:00:00Z", phase: "review" },
];

describe("due labels", () => {
  it("classifies items", () => {
    expect(dueInfo(states, "a", now)).toEqual({ kind: "due" });
    expect(dueInfo(states, "b", now)).toEqual({ kind: "later", days: 2 });
    expect(dueInfo(states, "c", now)).toEqual({ kind: "new" });
    expect(dueInfo(undefined, "a", now)).toEqual({ kind: "new" });
  });

  it("counts due and new units", () => {
    const units = [
      { itemId: "a", direction: "fwd" },
      { itemId: "b", direction: "fwd" },
      { itemId: "c", direction: "fwd" },
    ];
    expect(countDue(states, units, now)).toEqual({ due: 1, fresh: 1 });
  });

  it("formats relative due dates", () => {
    expect(dueLabelParts({ kind: "due" })).toEqual({ key: "now" });
    expect(dueLabelParts({ kind: "later", days: 1 }).value).toBe("Tomorrow");
    expect(dueLabelParts({ kind: "later", days: 3 }).value).toBe("In 3 days");
    expect(dueLabelParts({ kind: "later", days: 14 }).value).toBe("In 2 weeks");
  });
});
