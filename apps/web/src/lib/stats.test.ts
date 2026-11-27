import { describe, expect, it } from "vitest";
import { heatColumns, heatLevel, weekday, weekdayShort } from "./stats";
import { shortDuration } from "./time";

describe("heatLevel", () => {
  it("maps counts to 4 shades relative to the max", () => {
    expect(heatLevel(0, 10)).toBe(0);
    expect(heatLevel(3, 10)).toBe(1);
    expect(heatLevel(6, 10)).toBe(2);
    expect(heatLevel(10, 10)).toBe(3);
    expect(heatLevel(5, 0)).toBe(0);
  });
});

describe("heatColumns", () => {
  it("pads the first week so rows are weekdays (Monday first)", () => {
    // 2026-11-25 is a Wednesday.
    const days = [
      "2026-11-25",
      "2026-11-26",
      "2026-11-27",
      "2026-11-28",
      "2026-11-29",
      "2026-11-30",
    ].map((day) => ({ day }));
    const cols = heatColumns(days);
    expect(cols).toHaveLength(2);
    expect(cols[0]?.slice(0, 2)).toEqual([null, null]);
    expect(cols[0]?.[2]).toEqual({ day: "2026-11-25" });
    expect(cols[1]).toEqual([{ day: "2026-11-30" }]); // Monday
    expect(heatColumns([])).toEqual([]);
  });

  it("knows weekdays", () => {
    expect(weekday("2026-11-27")).toBe(5);
    expect(weekdayShort("2026-11-27")).toBe("Fri");
  });
});

describe("shortDuration", () => {
  it("formats seconds, minutes and hours", () => {
    expect(shortDuration(45_000)).toBe("45 s");
    expect(shortDuration(4 * 60_000)).toBe("4 min");
    expect(shortDuration(65 * 60_000)).toBe("1 h 5 min");
    expect(shortDuration(120 * 60_000)).toBe("2 h");
  });
});
