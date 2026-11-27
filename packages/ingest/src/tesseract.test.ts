import { afterAll, describe, expect, it } from "vitest";
import { closeTesseract, ocrTextToMarkdown, tesseractTranscribe } from "./tesseract.js";
import { textImage } from "./testing/make-pdf.js";

afterAll(() => closeTesseract());

describe("tesseract fallback", () => {
  it("reads printed text offline", { timeout: 60_000 }, async () => {
    const img = await textImage(["Photosynthesis makes", "sugar from light"], 900, 220);
    const r = await tesseractTranscribe({ data: img.png });
    expect(r.engine).toBe("tesseract");
    expect(r.markdown.toLowerCase()).toContain("photosynthesis");
    expect(r.markdown.toLowerCase()).toContain("light");
  });

  it("joins lines and hyphenated words into paragraphs", () => {
    expect(ocrTextToMarkdown("Zell-\nmembran trennt\ninnen\n\nZweiter Absatz\n")).toBe(
      "Zellmembran trennt innen\n\nZweiter Absatz",
    );
  });
});
