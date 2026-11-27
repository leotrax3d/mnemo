import { describe, expect, it } from "vitest";
import { ingestKindFromName } from "./ingest.js";
import { chunkMarkdown, extractSummary } from "./sources.js";

describe("extractSummary", () => {
  it("takes the first prose paragraphs and skips headings, code and tables", () => {
    const md = [
      "<!-- page 1 -->",
      "# Title",
      "```\ncode that is long enough to count here\n```",
      "| a | b |\n|---|---|",
      "Cells are the **basic** unit of life, see [this](http://x).",
      "Short.",
      "Membranes separate the inside from the outside.",
    ].join("\n\n");
    expect(extractSummary(md)).toBe(
      "Cells are the basic unit of life, see this. Membranes separate the inside from the outside.",
    );
  });

  it("cuts long text at a word with an ellipsis", () => {
    const s = extractSummary("word ".repeat(200), 50);
    expect(s.length).toBeLessThanOrEqual(50);
    expect(s.endsWith("…")).toBe(true);
  });
});

describe("ingestKindFromName", () => {
  it("maps extensions", () => {
    expect(ingestKindFromName("Lecture 3.PDF")).toBe("pdf");
    expect(ingestKindFromName("board.jpeg")).toBe("image");
    expect(ingestKindFromName("Spanish.apkg")).toBe("anki");
    expect(ingestKindFromName("Export-123.zip")).toBe("notion");
    expect(ingestKindFromName("Notebook.docx")).toBe("docx");
    expect(ingestKindFromName("virus.exe")).toBeNull();
  });
});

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

  it("tracks pages from markers and drops the markers", () => {
    const para = (n: number) => `Page text ${n}. ${"Words go here. ".repeat(20)}`;
    const md = [
      "<!-- page 1 -->",
      "# Intro",
      para(1),
      "<!-- page 2 -->\n" + para(2),
      "<!-- page 3 -->",
      para(3),
    ].join("\n\n");
    const chunks = chunkMarkdown(md, 400);
    expect(chunks[0]?.page).toBe(1);
    expect(chunks.at(-1)?.page).toBe(3);
    expect(chunks.some((c) => c.page === 2)).toBe(true);
    for (const c of chunks) expect(c.text).not.toContain("<!--");
  });

  it("defaults to about 800 tokens per chunk", () => {
    const md = Array.from(
      { length: 40 },
      (_, i) => `Paragraph ${i}. ${"abc def ".repeat(40)}`,
    ).join("\n\n");
    const chunks = chunkMarkdown(md);
    for (const c of chunks.slice(0, -1)) {
      expect(c.text.length).toBeGreaterThan(2400);
      expect(c.text.length).toBeLessThanOrEqual(3200);
    }
  });

  it("ignores empty input and normalizes CRLF", () => {
    expect(chunkMarkdown("\n\n  \n")).toEqual([]);
    expect(chunkMarkdown("a\r\n\r\nb")[0]?.text).toBe("a\n\nb");
  });
});
