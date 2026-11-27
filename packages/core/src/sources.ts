/**
 * Sources are user material (PDF, web page, notes) extracted to Markdown and split into chunks.
 * On disk: `sources/<id>/source.json` (meta), `extracted.md`, `chunks.json`, plus the original.
 * Agents list sources, then pull single chunks on demand instead of reading whole files.
 */
import { z } from "zod";
import { IdSchema } from "./schemas.js";

export const SOURCE_KINDS = [
  "text",
  "markdown",
  "pdf",
  "image",
  "web",
  "youtube",
  "docx",
  "html",
  "notion",
  "onenote",
] as const;
export type SourceKind = (typeof SOURCE_KINDS)[number];

export const SourceMetaSchema = z.strictObject({
  id: IdSchema,
  title: z.string().trim().min(1, "empty").max(300, "over 300 chars"),
  kind: z.enum(SOURCE_KINDS),
  createdAt: z.iso.datetime({ offset: true }),
  /** Original file name inside the source folder, if any. */
  file: z.string().max(255).optional(),
  url: z.url().optional(),
  /** Page count (PDF). */
  pages: z.number().int().min(1).optional(),
  /** Pages transcribed from images (scans) and by what: a vision model or Tesseract. */
  ocr: z
    .strictObject({
      pages: z.array(z.number().int().min(1)).max(10_000),
      engine: z.enum(["vision", "tesseract", "mixed"]),
    })
    .optional(),
  /** Short extractive summary shown to the agent next to the chunk index. */
  summary: z.string().max(600).optional(),
});
export type SourceMeta = z.infer<typeof SourceMetaSchema>;

export const SourceChunkSchema = z.strictObject({
  index: z.number().int().min(0),
  /** Nearest heading above the chunk, for the chunk overview. */
  heading: z.string().max(300).optional(),
  page: z.number().int().min(1).optional(),
  text: z.string(),
});
export type SourceChunk = z.infer<typeof SourceChunkSchema>;

export const SourceChunksSchema = z.array(SourceChunkSchema).max(100_000);

export const ImportTextSourceBody = z.strictObject({
  title: z.string().trim().min(1, "empty").max(300),
  text: z.string().min(1, "empty").max(2_000_000, "over 2,000,000 chars"),
  kind: z.enum(["text", "markdown"]).default("markdown"),
});

export const SourceChunkQuery = z.strictObject({
  chunk: z.coerce.number().int().min(0).optional(),
});

export interface SourceSummary {
  id: string;
  title: string;
  kind: SourceKind;
  chunks: number;
  chars: number;
  pages?: number;
}

export interface SourceOverview extends SourceSummary {
  /** One line per chunk, so the agent can pick what to read. */
  toc: { index: number; heading?: string; page?: number; chars: number }[];
}

export interface SourceChunkDto {
  sourceId: string;
  index: number;
  of: number;
  heading?: string;
  page?: number;
  text: string;
}

/** Target chunk size in chars (≈ 800 tokens). Paragraphs are never split unless huge. */
export const CHUNK_TARGET = 3200;

/** Page marker written by extractors into `extracted.md`: `<!-- page 3 -->` on its own line. */
export const PAGE_MARKER = /^<!--\s*page\s+(\d{1,5})\s*-->$/;

export function pageMarker(page: number): string {
  return `<!-- page ${page} -->`;
}

/**
 * Splits Markdown into chunks at headings and paragraph boundaries, keeping each chunk near
 * `target` chars. Each chunk remembers the nearest heading above it and, when the text has page
 * markers, the page it starts on (markers themselves are dropped from chunk text).
 */
export function chunkMarkdown(markdown: string, target = CHUNK_TARGET): SourceChunk[] {
  const blocks = markdown
    .replace(/\r\n?/g, "\n")
    .replace(/^[ \t]*(<!--\s*page\s+\d{1,5}\s*-->)[ \t]*$/gm, "\n$1\n")
    .split(/\n{2,}/);
  const chunks: SourceChunk[] = [];
  let buf: string[] = [];
  let size = 0;
  let heading: string | undefined;
  let bufHeading: string | undefined;
  let page: number | undefined;
  let bufPage: number | undefined;
  const flush = () => {
    const text = buf.join("\n\n").trim();
    if (text) {
      chunks.push({
        index: chunks.length,
        ...(bufHeading ? { heading: bufHeading } : {}),
        ...(bufPage ? { page: bufPage } : {}),
        text,
      });
    }
    buf = [];
    size = 0;
  };
  const pieces = blocks.flatMap((b) => {
    if (b.length <= target * 1.5) return [b];
    // Split oversize blocks at sentence ends.
    const out: string[] = [];
    let cur = "";
    for (const s of b.split(/(?<=[.!?])\s+/)) {
      if (cur && cur.length + s.length > target) {
        out.push(cur);
        cur = "";
      }
      cur = cur ? `${cur} ${s}` : s;
    }
    if (cur) out.push(cur);
    return out;
  });
  for (const block of pieces) {
    const trimmed = block.trim();
    if (!trimmed) continue;
    const pm = PAGE_MARKER.exec(trimmed);
    if (pm) {
      page = Number(pm[1]);
      continue;
    }
    const h = /^#{1,6}\s+(.+)$/m.exec(trimmed);
    const isHeading = h !== null && trimmed.startsWith("#");
    if (isHeading && size > target / 3) flush();
    if (isHeading) heading = h[1]?.trim().slice(0, 300);
    if (size === 0) {
      bufHeading = heading;
      bufPage = page;
    }
    if (size > 0 && size + block.length > target) {
      flush();
      bufHeading = heading;
      bufPage = page;
    }
    buf.push(block);
    size += block.length + 2;
  }
  flush();
  return chunks;
}

/**
 * Short extractive summary for the agent (no model call): the first prose paragraphs, at most
 * `max` chars, without headings, page markers, tables or code.
 */
export function extractSummary(markdown: string, max = 400): string {
  const out: string[] = [];
  let len = 0;
  let inCode = false;
  for (const raw of markdown.replace(/\r\n?/g, "\n").split(/\n{2,}/)) {
    const b = raw.trim();
    const fences = (b.match(/```/g) ?? []).length;
    const skip = inCode || !b || /^(#|\||```|<!--|\$\$)/.test(b);
    if (fences % 2 === 1) inCode = !inCode;
    if (skip) continue;
    const text = b
      .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
      .replace(/\[([^\]]*)\]\([^)]*\)/g, "$1")
      .replace(/[*_`>]/g, "")
      .replace(/\s+/g, " ")
      .trim();
    if (text.length < 20) continue;
    out.push(text);
    len += text.length + 1;
    if (len >= max) break;
  }
  const s = out.join(" ");
  if (s.length <= max) return s;
  const cut = s.slice(0, max - 1);
  return `${cut.slice(0, Math.max(cut.lastIndexOf(" "), max / 2))}…`;
}
