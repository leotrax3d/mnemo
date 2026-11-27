import { LearningObjectSchema } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { GALLERY_FIXTURES, emptyOf } from "./gallery-fixtures";

describe("gallery fixtures", () => {
  for (const [type, obj] of Object.entries(GALLERY_FIXTURES)) {
    it(`${type} is a valid object, filled and empty`, () => {
      expect(LearningObjectSchema.safeParse(obj).error?.message).toBeUndefined();
      expect(LearningObjectSchema.safeParse(emptyOf(obj)).success).toBe(true);
    });
  }
});
