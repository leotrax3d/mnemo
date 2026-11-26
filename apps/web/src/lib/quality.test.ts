import { describe, expect, it } from "vitest";
import { qualityLevel } from "./quality";

describe("qualityLevel", () => {
  it("maps lint scores to badge levels", () => {
    expect(qualityLevel(100)).toBe("good");
    expect(qualityLevel(90)).toBe("good");
    expect(qualityLevel(89)).toBe("fair");
    expect(qualityLevel(70)).toBe("fair");
    expect(qualityLevel(69)).toBe("poor");
    expect(qualityLevel(0)).toBe("poor");
  });
});
