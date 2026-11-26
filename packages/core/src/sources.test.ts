import { describe, expect, it } from "vitest";
import { chunkMarkdown } from "./sources.js";

describe("chunkMarkdown", () => {
  it("keeps a short text in one chunk with its heading", () => {
    expect(chunkMarkdown("# Cells\n\nAll living things are made of cells.")).toEqual([
      { index: 0, heading: "Cells", text: "# Cells\n\nAll living things are made of cells." },
    ]);
  });

  it("splits at headings once a chunk has content, and tracks the nearest heading", () => {
    const para = (n: number) => `Paragraph ${n}. ${"Lorem ipsum dolor sit amet. ".repeat(12)}`;
    const md = [`# One`, para(1), para(2), `## Two`, para(3), para(4), para(5), para(6)].join(
      "\n\n",
    );
    const chunks = chunkMarkdown(md, 800);
    expect(chunks.length).toBeGreaterThan(2);
    expect(chunks.map((c) => c.index)).toEqual(chunks.map((_, i) => i));
    expect(chunks[0]?.heading).toBe("One");
    expect(chunks.at(-1)?.heading).toBe("Two");
    expect(chunks.some((c) => c.text.startsWith("## Two"))).toBe(true);
    for (const c of chunks) expect(c.text.length).toBeLessThanOrEqual(800 * 1.5);
    // Nothing lost.
    expect(
      chunks
        .map((c) => c.text)
        .join("\n\n")
        .replace(/\s+/g, " "),
    ).toBe(md.replace(/\s+/g, " ").trim());
  });

  it("splits an oversize paragraph at sentence ends", () => {
    const long = Array.from({ length: 60 }, (_, i) => `Sentence number ${i} is here.`).join(" ");
    const chunks = chunkMarkdown(long, 300);
    expect(chunks.length).toBeGreaterThan(3);
    for (const c of chunks) expect(c.text.endsWith(".")).toBe(true);
  });

  it("ignores empty input and normalizes CRLF", () => {
    expect(chunkMarkdown("\n\n  \n")).toEqual([]);
    expect(chunkMarkdown("a\r\n\r\nb")[0]?.text).toBe("a\n\nb");
  });
});
