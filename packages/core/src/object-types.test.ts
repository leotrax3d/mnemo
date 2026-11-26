import { describe, expect, it } from "vitest";
import { OBJECT_TYPES, isObjectType } from "./object-types.js";

describe("isObjectType", () => {
  it("accepts every known type", () => {
    for (const t of OBJECT_TYPES) expect(isObjectType(t)).toBe(true);
  });

  it("rejects unknown values", () => {
    expect(isObjectType("html")).toBe(false);
    expect(isObjectType(42)).toBe(false);
    expect(isObjectType(undefined)).toBe(false);
  });
});
