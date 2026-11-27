/**
 * PDF → Markdown with `<!-- page N -->` markers. The text layer is turned into lines and
 * paragraphs (bigger fonts become headings). Pages with (almost) no text but an image are scans:
 * they are rendered to PNG and handed to `transcribe` (a vision model, Tesseract as fallback).
 */
import { pageMarker } from "@mnemo/core";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";
import type * as PdfJsModule from "pdfjs-dist/legacy/build/pdf.mjs";
import type { PDFPageProxy } from "pdfjs-dist/legacy/build/pdf.mjs";
import type { Progress, Transcriber, TranscribeResult } from "./types.js";

type PdfJs = typeof PdfJsModule;
/** pdf.js render parameters; its canvas types are DOM types, @napi-rs/canvas stands in. */
type RenderParams = Parameters<PDFPageProxy["render"]>[0];
let pdfjsPromise: Promise<PdfJs> | null = null;
function pdfjs(): Promise<PdfJs> {
  pdfjsPromise ??= import("pdfjs-dist/legacy/build/pdf.mjs");
  return pdfjsPromise;
}

const require = createRequire(import.meta.url);
function pdfjsAsset(dir: string): string {
  const root = path.dirname(require.resolve("pdfjs-dist/package.json"));
  return `${pathToFileURL(path.join(root, dir)).href}/`;
}

/** Fewer non-space chars than this on a page with an image = scanned page. */
export const SCANNED_PAGE_CHARS = 25;
/** Rendered width for transcription (≈ 200 dpi for A4/Letter). */
const RENDER_WIDTH = 1600;

interface TextItem {
  str: string;
  x: number;
  y: number;
  size: number;
  width: number;
  eol: boolean;
}

interface Line {
  text: string;
  y: number;
  size: number;
}

export interface PdfResult {
  title?: string;
  markdown: string;
  pages: number;
  /** Pages transcribed from images, with the engine used. */
  ocr: { page: number; engine: TranscribeResult["engine"] }[];
  usage: { input: number; output: number };
  warnings: string[];
}

export interface PdfOptions {
  transcribe?: Transcriber | undefined;
  onProgress?: Progress | undefined;
  signal?: AbortSignal | undefined;
  /** Hard limit on pages read (very large files). */
  maxPages?: number | undefined;
}

function toLines(items: TextItem[]): Line[] {
  // Sort top-to-bottom (PDF y grows upwards), then left-to-right.
  const sorted = [...items].sort((a, b) => b.y - a.y || a.x - b.x);
  const lines: { items: TextItem[]; y: number; size: number }[] = [];
  for (const it of sorted) {
    const last = lines.at(-1);
    if (last && Math.abs(last.y - it.y) <= Math.max(2, it.size * 0.4)) {
      last.items.push(it);
      last.size = Math.max(last.size, it.size);
    } else lines.push({ items: [it], y: it.y, size: it.size });
  }
  return lines
    .map((l) => {
      const parts = l.items.sort((a, b) => a.x - b.x);
      let text = "";
      let end = -Infinity;
      for (const p of parts) {
        const gap = p.x - end;
        if (text && gap > p.size * 0.15 && !text.endsWith(" ") && !p.str.startsWith(" "))
          text += " ";
        text += p.str;
        end = p.x + p.width;
      }
      return { text: text.replace(/\s+/g, " ").trim(), y: l.y, size: l.size };
    })
    .filter((l) => l.text);
}

/** Body font size: the size covering the most characters. */
function bodySize(pages: Line[][]): number {
  const weight = new Map<number, number>();
  for (const l of pages.flat()) {
    const s = Math.round(l.size * 2) / 2;
    weight.set(s, (weight.get(s) ?? 0) + l.text.length);
  }
  let best = 11;
  let max = -1;
  for (const [s, w] of weight)
    if (w > max) {
      best = s;
      max = w;
    }
  return best;
}

/**
 * Lines repeated at the top or bottom of most pages (running headers, footers). Only short lines
 * in body size or smaller count: a bigger line is a heading, even when it repeats ("Chapter N").
 */
function boilerplate(pages: Line[][], body: number): Set<string> {
  const counts = new Map<string, number>();
  const norm = (t: string) => t.replace(/\d+/g, "#").toLowerCase();
  for (const lines of pages) {
    const edge = new Set(
      [...lines.slice(0, 2), ...lines.slice(-2)]
        .filter((l) => l.text.length <= 60 && l.size <= body * 1.15)
        .map((l) => norm(l.text)),
    );
    for (const t of edge) counts.set(t, (counts.get(t) ?? 0) + 1);
  }
  const min = Math.max(3, Math.ceil(pages.length * 0.5));
  return new Set([...counts].filter(([, n]) => n >= min).map(([t]) => t));
}

function pageMarkdown(lines: Line[], body: number, drop: Set<string>): string {
  const norm = (t: string) => t.replace(/\d+/g, "#").toLowerCase();
  const blocks: string[] = [];
  let para = "";
  let prev: Line | null = null;
  const flush = () => {
    if (para.trim()) blocks.push(para.trim());
    para = "";
  };
  for (const l of lines) {
    if (drop.has(norm(l.text)) || /^(page\s*)?\d{1,4}$/i.test(l.text)) continue;
    const ratio = l.size / body;
    const isHeading = ratio >= 1.2 && l.text.length <= 120 && !/[.,;:]$/.test(l.text);
    if (isHeading) {
      flush();
      const hashes = ratio >= 1.6 ? "#" : ratio >= 1.35 ? "##" : "###";
      // A heading split over two lines continues the previous heading block.
      const last = blocks.at(-1);
      if (
        prev &&
        last?.startsWith(hashes + " ") &&
        Math.abs(prev.size - l.size) < 0.5 &&
        prev.y - l.y < l.size * 1.8
      )
        blocks[blocks.length - 1] = `${last} ${l.text}`;
      else blocks.push(`${hashes} ${l.text}`);
      prev = l;
      continue;
    }
    const gap = prev ? prev.y - l.y : 0;
    const bullet = /^([•▪◦‣–-]|\d{1,2}[.)])\s+/.exec(l.text);
    if (prev && (gap > l.size * 1.9 || gap < 0 || prev.size / body >= 1.2)) flush();
    if (bullet) {
      flush();
      para = l.text.replace(/^[•▪◦‣–]\s+/, "- ");
    } else if (!para) para = l.text;
    else if (/[A-Za-zÀ-ÿ]-$/.test(para) && /^[a-zà-ÿ]/.test(l.text))
      para = para.slice(0, -1) + l.text;
    else para += ` ${l.text}`;
    prev = l;
  }
  flush();
  return blocks.join("\n\n");
}

async function renderPage(page: PDFPageProxy): Promise<Uint8Array> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const base = page.getViewport({ scale: 1 });
  const viewport = page.getViewport({ scale: Math.min(3, RENDER_WIDTH / base.width) });
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  await page.render({
    canvas: canvas as unknown as RenderParams["canvas"],
    canvasContext: ctx as unknown as RenderParams["canvasContext"],
    viewport,
  }).promise;
  return new Uint8Array(canvas.toBuffer("image/png"));
}

export async function extractPdf(data: Uint8Array, opts: PdfOptions = {}): Promise<PdfResult> {
  const lib = await pdfjs();
  const task = lib.getDocument({
    data: new Uint8Array(data),
    disableFontFace: true,
    useSystemFonts: false,
    standardFontDataUrl: pdfjsAsset("standard_fonts"),
    cMapUrl: pdfjsAsset("cmaps"),
    cMapPacked: true,
    verbosity: 0,
  });
  const doc = await task.promise;
  const warnings: string[] = [];
  try {
    const total = Math.min(doc.numPages, opts.maxPages ?? Infinity);
    if (total < doc.numPages)
      warnings.push(`Only the first ${total} of ${doc.numPages} pages were read.`);
    let title: string | undefined;
    try {
      const meta = await doc.getMetadata();
      const t = (meta.info as { Title?: unknown } | undefined)?.Title;
      if (typeof t === "string" && t.trim()) title = t.trim().slice(0, 300);
    } catch {
      // no metadata
    }
    const imageOps = new Set([
      lib.OPS.paintImageXObject,
      lib.OPS.paintInlineImageXObject,
      lib.OPS.paintImageMaskXObject,
    ]);
    const pageLines: Line[][] = [];
    const scanned: number[] = [];
    for (let n = 1; n <= total; n++) {
      if (opts.signal?.aborted) throw new Error("cancelled");
      opts.onProgress?.({ stage: `Reading page ${n} of ${total}`, done: n - 1, total });
      const page = await doc.getPage(n);
      const content = await page.getTextContent();
      const items: TextItem[] = [];
      for (const raw of content.items) {
        if (!("str" in raw)) continue;
        const [a = 0, b = 0, c = 0, d = 0, e = 0, f = 0] = raw.transform as number[];
        void a;
        void b;
        items.push({
          str: raw.str,
          x: e,
          y: f,
          size: Math.hypot(c, d) || raw.height || 11,
          width: raw.width,
          eol: raw.hasEOL,
        });
      }
      const lines = toLines(items);
      pageLines.push(lines);
      const chars = lines.reduce((s, l) => s + l.text.replace(/\s/g, "").length, 0);
      if (chars < SCANNED_PAGE_CHARS) {
        const ops = await page.getOperatorList();
        if (ops.fnArray.some((fn) => imageOps.has(fn))) scanned.push(n);
      }
      page.cleanup();
    }

    const body = bodySize(pageLines.filter((_, i) => !scanned.includes(i + 1)));
    const drop = boilerplate(pageLines, body);
    const out: string[] = [];
    const ocr: PdfResult["ocr"] = [];
    const usage = { input: 0, output: 0 };
    let scanIndex = 0;
    for (let n = 1; n <= total; n++) {
      out.push(pageMarker(n));
      if (!scanned.includes(n)) {
        const md = pageMarkdown(pageLines[n - 1] ?? [], body, drop);
        if (md) out.push(md);
        continue;
      }
      scanIndex++;
      if (!opts.transcribe) {
        warnings.push(`Page ${n} is a scan and no transcriber is available.`);
        continue;
      }
      if (opts.signal?.aborted) throw new Error("cancelled");
      opts.onProgress?.({
        stage: `Transcribing scanned page ${n} (${scanIndex} of ${scanned.length})`,
        done: scanIndex - 1,
        total: scanned.length,
      });
      const page = await doc.getPage(n);
      const png = await renderPage(page);
      page.cleanup();
      try {
        const r = await opts.transcribe({ data: png, mediaType: "image/png", page: n });
        if (r.usage) {
          usage.input += r.usage.input;
          usage.output += r.usage.output;
        }
        ocr.push({ page: n, engine: r.engine });
        if (r.markdown.trim()) out.push(r.markdown.trim());
      } catch (err) {
        warnings.push(
          `Page ${n}: ${(err as Error).message.split("\n")[0] ?? "transcription failed"}`,
        );
      }
    }
    opts.onProgress?.({ stage: "Chunking", done: total, total });
    return {
      ...(title ? { title } : {}),
      markdown: out.join("\n\n"),
      pages: doc.numPages,
      ocr,
      usage,
      warnings,
    };
  } finally {
    await task.destroy();
  }
}
