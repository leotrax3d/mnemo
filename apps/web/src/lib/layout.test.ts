import { describe, expect, it } from "vitest";
import { layoutForWidth } from "./layout";

describe("layoutForWidth", () => {
  it.each([
    [390, "phone"],
    [767, "phone"],
    [768, "tablet"],
    [1023, "tablet"],
    [1024, "desktop"],
    [1440, "desktop"],
  ] as const)("%i px -> %s", (width, mode) => {
    expect(layoutForWidth(width)).toBe(mode);
  });
});
