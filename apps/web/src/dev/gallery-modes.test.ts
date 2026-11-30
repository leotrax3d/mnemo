import { describe, expect, it } from "vitest";
import { GALLERY_MODES, runMode } from "./gallery-modes";

describe("gallery learning modes", () => {
  for (const mode of GALLERY_MODES) {
    it(`${mode.slug} is a valid example with distinct initial and checked views`, () => {
      expect(mode.plugin.schema.safeParse(mode.object.data).error?.message).toBeUndefined();
      const initial = runMode(mode, null);
      const checked = runMode(mode, mode.attempt.state, mode.attempt.action, mode.attempt.fields);
      expect(JSON.stringify(checked.tree)).not.toEqual(JSON.stringify(initial.tree));
      expect(checked.state).not.toEqual(mode.attempt.state);
    });
  }
});
