import { chunkMarkdown } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { extractPdf } from "./pdf.js";
import { makePdf, textImage } from "./testing/make-pdf.js";

const body = (n: number) =>
  Array.from({ length: 6 }, (_, i) => ({
    text: `Line ${i} of page ${n} explains how cells use energy in many small steps.`,
  }));

describe("extractPdf", () => {
  it("reads text pages with headings, page markers and without running footers", async () => {
    const pages = [1, 2, 3].map((n) => ({
      lines: [
        { text: n === 1 ? "Cell Biology" : `Section ${n}`, size: n === 1 ? 24 : 16 },
        ...body(n),
        { text: "Biology Course Notes", size: 8 },
      ],
    }));
    const pdf = makePdf(pages, "Cells 101");
    const stages: string[] = [];
    const r = await extractPdf(pdf, { onProgress: (p) => stages.push(p.stage) });
    expect(r.title).toBe("Cells 101");
    expect(r.pages).toBe(3);
    expect(r.ocr).toEqual([]);
    expect(r.markdown).toContain("<!-- page 2 -->");
    expect(r.markdown).toContain("# Cell Biology");
    expect(r.markdown).toMatch(/##+ Section 2/);
    expect(r.markdown).toContain("Line 0 of page 1 explains");
    expect(r.markdown).not.toContain("Biology Course Notes");
    expect(stages).toContain("Reading page 2 of 3");
    const chunks = chunkMarkdown(r.markdown, 300);
    expect(chunks[0]?.page).toBe(1);
    expect(chunks.at(-1)?.page).toBe(3);
  });

  it("routes scanned pages to the transcriber and records usage", async () => {
    const img = await textImage(["Mitochondria"], 300, 120);
    const pdf = makePdf([{ lines: body(1) }, { image: img }]);
    const seen: { page?: number; bytes: number }[] = [];
    const r = await extractPdf(pdf, {
      transcribe: (i) => {
        expect(i.mediaType).toBe("image/png");
        seen.push({ ...(i.page ? { page: i.page } : {}), bytes: i.data.length });
        return Promise.resolve({
          markdown: "Mitochondria (transcribed)",
          engine: "vision",
          usage: { input: 1200, output: 40 },
        });
      },
    });
    expect(seen).toHaveLength(1);
    expect(seen[0]?.page).toBe(2);
    expect(seen[0]?.bytes).toBeGreaterThan(1000);
    // PNG signature.
    expect(r.ocr).toEqual([{ page: 2, engine: "vision" }]);
    expect(r.usage).toEqual({ input: 1200, output: 40 });
    expect(r.markdown).toMatch(/<!-- page 2 -->\n\nMitochondria \(transcribed\)/);
  });

  it("warns when a scan can't be transcribed", async () => {
    const img = await textImage(["x"], 200, 100);
    const r = await extractPdf(makePdf([{ image: img }]));
    expect(r.warnings[0]).toMatch(/Page 1 is a scan/);
  });

  it("rejects a file that isn't a PDF", async () => {
    await expect(extractPdf(new TextEncoder().encode("hello"))).rejects.toThrow();
  });
});
