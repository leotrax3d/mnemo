/**
 * PDF export with pdfkit and the embedded Geist font (the app's own, vendored in fonts/;
 * nothing is fetched). Sheets: headings, paragraphs, lists, tables, code, callouts; math and
 * mermaid are printed as their source (no browser to render them). Decks and vocab: printable
 * card sheets, 2 × 5 cards per A4 page, each fronts page followed by its backs page mirrored for
 * long-edge duplex printing. Mind maps: SVG → PDF on a page sized to the map. Quizzes:
 * questions with boxes / lines, answer key with explanations on the last page.
 */
import {
  cardSides,
  clozeBack,
  formatNumber,
  generateInstance,
  type Deck,
  type LearningObject,
  type MathGenerator,
  type Mindmap,
  type Quiz,
  type Sheet,
  type Vocab,
} from "@mnemo/core";
import { createRequire } from "node:module";
import path from "node:path";
import { fileURLToPath } from "node:url";
import PDFDocument from "pdfkit";
import { mindmapSvg } from "./mindmap-svg.js";

const require = createRequire(import.meta.url);
const SVGtoPDF = require("svg-to-pdfkit") as (
  doc: PDFKit.PDFDocument,
  svg: string,
  x: number,
  y: number,
  opts: {
    width?: number;
    height?: number;
    assumePt?: boolean;
    fontCallback?: (family: string, bold: boolean, italic: boolean) => string;
  },
) => void;

// Vendored Geist TTFs (SIL OFL, see fonts/OFL.txt): the `geist` npm package would pull in Next.js.
const FONT_DIR = fileURLToPath(new URL("../fonts/", import.meta.url));
const FONTS = {
  regular: path.join(FONT_DIR, "Geist-Regular.ttf"),
  bold: path.join(FONT_DIR, "Geist-SemiBold.ttf"),
  italic: path.join(FONT_DIR, "Geist-Italic.ttf"),
  mono: path.join(FONT_DIR, "GeistMono-Regular.ttf"),
} as const;
type Font = keyof typeof FONTS;

const C = {
  text: "#18181b",
  muted: "#71717a",
  border: "#e4e4e7",
  soft: "#f4f4f5",
};

export const PDF_TYPES = ["sheet", "deck", "vocab", "mindmap", "quiz", "math_generator"] as const;
export type PdfType = (typeof PDF_TYPES)[number];

export function canExportPdf(type: LearningObject["type"]): type is PdfType {
  return (PDF_TYPES as readonly string[]).includes(type);
}

function newDoc(title: string, opts: PDFKit.PDFDocumentOptions = {}): PDFKit.PDFDocument {
  const doc = new PDFDocument({
    size: "A4",
    margin: 56,
    bufferPages: true,
    info: { Title: title, Creator: "Mnemo" },
    ...opts,
  });
  for (const [name, file] of Object.entries(FONTS)) doc.registerFont(name, file);
  doc.font("regular");
  if (opts.autoFirstPage !== false) doc.fillColor(C.text);
  return doc;
}

function finish(doc: PDFKit.PDFDocument): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    doc.on("data", (c: Buffer) => chunks.push(c));
    doc.on("end", () => resolve(new Uint8Array(Buffer.concat(chunks))));
    doc.on("error", reject);
    doc.end();
  });
}

/* ------------------------------------------------------------- inline Markdown */

interface Span {
  text: string;
  font: Font;
}

/** `**bold**`, `*italic*` / `_italic_`, `` `code` ``, `$math$` (mono), `[text](url)` → text. */
export function inlineSpans(md: string): Span[] {
  const out: Span[] = [];
  const re =
    /(\*\*[^*]+\*\*|`[^`]+`|\$[^$\n]+\$|\*[^*\s][^*]*\*|_[^_\s][^_]*_|\[[^\]]+\]\([^)]+\))/g;
  let last = 0;
  for (const m of md.matchAll(re)) {
    const tok = m[0];
    const at = m.index;
    if (at > last) out.push({ text: md.slice(last, at), font: "regular" });
    if (tok.startsWith("**")) out.push({ text: tok.slice(2, -2), font: "bold" });
    else if (tok.startsWith("`")) out.push({ text: tok.slice(1, -1), font: "mono" });
    else if (tok.startsWith("$")) out.push({ text: tok.slice(1, -1), font: "mono" });
    else if (tok.startsWith("["))
      out.push({ text: tok.slice(1, tok.indexOf("]")), font: "regular" });
    else out.push({ text: tok.slice(1, -1), font: "italic" });
    last = at + tok.length;
  }
  if (last < md.length) out.push({ text: md.slice(last), font: "regular" });
  return out.filter((s) => s.text.length > 0);
}

export function plainText(md: string): string {
  return md
    .split("\n")
    .map((l) =>
      inlineSpans(l.replace(/^\s*(#{1,6}|[-*+]|\d+[.)]|>)\s+/, ""))
        .map((s) => s.text)
        .join(""),
    )
    .join("\n")
    .trim();
}

function richText(
  doc: PDFKit.PDFDocument,
  md: string,
  opts: { size?: number; color?: string; x?: number; width?: number; indent?: number } = {},
): void {
  const spans = inlineSpans(md.replace(/\s*\n\s*/g, " "));
  if (spans.length === 0) return;
  doc.fontSize(opts.size ?? 11).fillColor(opts.color ?? C.text);
  const x = opts.x ?? doc.page.margins.left;
  const width = opts.width ?? doc.page.width - doc.page.margins.right - x;
  spans.forEach((s, i) => {
    doc.font(s.font);
    const continued = i < spans.length - 1;
    if (i === 0) doc.text(s.text, x, doc.y, { width, continued, lineGap: 2 });
    else doc.text(s.text, { continued, lineGap: 2 });
  });
  doc.font("regular");
}

/* ------------------------------------------------------------------ sheet */

function ensureSpace(doc: PDFKit.PDFDocument, h: number): void {
  if (doc.y + h > doc.page.height - doc.page.margins.bottom) doc.addPage();
}

function markdownBlocks(doc: PDFKit.PDFDocument, md: string): void {
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  const para: string[] = [];
  const flush = () => {
    if (para.length) {
      ensureSpace(doc, 30);
      richText(doc, para.join(" "));
      doc.moveDown(0.6);
      para.length = 0;
    }
  };
  while (i < lines.length) {
    const line = lines[i] ?? "";
    const fence = /^```\s*(\w*)/.exec(line);
    if (fence) {
      flush();
      const lang = fence[1] ?? "";
      const code: string[] = [];
      i++;
      while (i < lines.length && !/^```/.test(lines[i] ?? "")) code.push(lines[i++] ?? "");
      i++;
      const text = code.join("\n");
      doc.font("mono").fontSize(9);
      const h = doc.heightOfString(text, { width: width - 16 }) + 16;
      ensureSpace(doc, Math.min(h, 200));
      if (lang === "mermaid") {
        doc
          .font("regular")
          .fontSize(8.5)
          .fillColor(C.muted)
          .text("Diagram (mermaid source)", left, doc.y);
        doc.moveDown(0.2);
      }
      const y = doc.y;
      doc.roundedRect(left, y, width, h, 4).fill(C.soft);
      doc
        .fillColor(C.text)
        .font("mono")
        .fontSize(9)
        .text(text, left + 8, y + 8, { width: width - 16 });
      doc.font("regular");
      doc.y = y + h;
      doc.x = left;
      doc.moveDown(0.6);
      continue;
    }
    if (/^\$\$/.test(line.trim())) {
      flush();
      const tex: string[] = [line.trim().replace(/^\$\$/, "")];
      while (!tex.join("\n").trim().endsWith("$$") && i + 1 < lines.length)
        tex.push(lines[++i] ?? "");
      i++;
      ensureSpace(doc, 24);
      doc
        .font("mono")
        .fontSize(10)
        .fillColor(C.text)
        .text(
          tex
            .join("\n")
            .replace(/\$\$\s*$/, "")
            .trim(),
          left,
          doc.y,
          { width, align: "center" },
        );
      doc.font("regular").moveDown(0.6);
      continue;
    }
    const h = /^(#{1,6})\s+(.*)$/.exec(line);
    if (h) {
      flush();
      const level = h[1]?.length ?? 1;
      ensureSpace(doc, 40);
      doc.moveDown(0.3);
      doc
        .font("bold")
        .fontSize(level <= 2 ? 14 : 12)
        .fillColor(C.text)
        .text(plainText(h[2] ?? ""), left, doc.y, { width });
      doc.font("regular").moveDown(0.3);
      i++;
      continue;
    }
    if (/^>\s?/.test(line)) {
      flush();
      const quote: string[] = [];
      while (i < lines.length && /^>\s?/.test(lines[i] ?? ""))
        quote.push((lines[i++] ?? "").replace(/^>\s?/, ""));
      const kind = /^\[!(NOTE|TIP|WARNING|IMPORTANT|CAUTION)\]/i.exec(quote[0] ?? "");
      if (kind) quote[0] = (quote[0] ?? "").slice(kind[0].length);
      const body = quote.join(" ").trim();
      doc.fontSize(10.5);
      const textH =
        doc.heightOfString(plainText(body), { width: width - 24 }) + (kind ? 16 : 0) + 16;
      ensureSpace(doc, textH);
      const y = doc.y;
      doc.rect(left, y, 2.5, textH).fill(kind ? C.text : C.border);
      if (kind) doc.rect(left + 2.5, y, width - 2.5, textH).fill(C.soft);
      doc.y = y + 8;
      if (kind) {
        doc
          .font("bold")
          .fontSize(8.5)
          .fillColor(C.muted)
          .text((kind[1] ?? "").toUpperCase(), left + 14, doc.y);
        doc.moveDown(0.2);
      }
      richText(doc, body, { size: 10.5, x: left + 14, width: width - 24 });
      doc.y = y + textH;
      doc.x = left;
      doc.moveDown(0.6);
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flush();
      const rows: string[][] = [];
      while (i < lines.length && /^\s*\|.*\|\s*$/.test(lines[i] ?? "")) {
        const l = (lines[i++] ?? "").trim();
        if (/^\|[\s:|-]+\|$/.test(l)) continue;
        rows.push(
          l
            .slice(1, -1)
            .split("|")
            .map((c) => plainText(c.trim())),
        );
      }
      const cols = Math.max(...rows.map((r) => r.length));
      const cw = width / cols;
      rows.forEach((r, ri) => {
        doc.font(ri === 0 ? "bold" : "regular").fontSize(9.5);
        const rh = Math.max(...r.map((c) => doc.heightOfString(c, { width: cw - 8 }))) + 8;
        ensureSpace(doc, rh);
        const y = doc.y;
        r.forEach((c, ci) =>
          doc.fillColor(C.text).text(c, left + ci * cw + 4, y + 4, { width: cw - 8 }),
        );
        doc
          .moveTo(left, y + rh)
          .lineTo(left + width, y + rh)
          .lineWidth(0.5)
          .stroke(C.border);
        doc.y = y + rh;
      });
      doc.font("regular").moveDown(0.6);
      continue;
    }
    const li = /^(\s*)([-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (li) {
      flush();
      const indent = Math.min(3, Math.floor((li[1]?.length ?? 0) / 2)) * 14;
      const bullet = /\d/.test(li[2] ?? "") ? (li[2] ?? "") : "•";
      ensureSpace(doc, 18);
      const y = doc.y;
      doc
        .font("regular")
        .fontSize(11)
        .fillColor(C.muted)
        .text(bullet, left + indent, y, { width: 16 });
      doc.y = y;
      richText(doc, li[3] ?? "", { x: left + indent + 16, width: width - indent - 16 });
      doc.moveDown(0.2);
      i++;
      if (!/^\s*([-*+]|\d+[.)])\s+/.test(lines[i] ?? "")) doc.moveDown(0.4);
      continue;
    }
    if (!line.trim()) flush();
    else para.push(line.trim());
    i++;
  }
  flush();
}

function title(doc: PDFKit.PDFDocument, text: string, sub?: string): void {
  doc
    .font("bold")
    .fontSize(20)
    .fillColor(C.text)
    .text(text, { width: doc.page.width - 112 });
  if (sub) doc.font("regular").fontSize(10).fillColor(C.muted).text(sub);
  doc.moveDown(1);
  doc.font("regular").fillColor(C.text);
}

function pageNumbers(doc: PDFKit.PDFDocument, label: string): void {
  const range = doc.bufferedPageRange();
  for (let p = range.start; p < range.start + range.count; p++) {
    doc.switchToPage(p);
    const bottom = doc.page.margins.bottom;
    doc.page.margins.bottom = 0;
    doc
      .font("regular")
      .fontSize(8)
      .fillColor(C.muted)
      .text(`${label} · ${p + 1}/${range.count}`, 0, doc.page.height - 32, {
        width: doc.page.width,
        align: "center",
      });
    doc.page.margins.bottom = bottom;
  }
}

async function sheetPdf(obj: Sheet): Promise<Uint8Array> {
  const doc = newDoc(obj.title);
  title(doc, obj.title);
  for (const s of obj.sections) {
    ensureSpace(doc, 60);
    doc.font("bold").fontSize(15).fillColor(C.text).text(s.heading, doc.page.margins.left, doc.y);
    doc.moveDown(0.4);
    markdownBlocks(doc, s.markdown);
    doc.moveDown(0.6);
  }
  pageNumbers(doc, obj.title);
  return finish(doc);
}

/* ------------------------------------------------------------- card sheets */

const COLS = 2;
const ROWS = 5;

interface PrintCard {
  front: string;
  back: string;
}

function cardsOf(obj: Deck | Vocab): PrintCard[] {
  if (obj.type === "deck")
    return obj.cards.map((c) => {
      const sides = cardSides(c);
      return {
        front: c.kind === "cloze" ? sides.prompt : c.front,
        back: c.kind === "cloze" ? clozeBack(c.front) + (c.back ? `\n\n${c.back}` : "") : c.back,
      };
    });
  return obj.entries.map((e) => ({
    front: e.gender ? `${e.term} (${e.gender}.)` : e.term,
    back: e.example ? `${e.translation}\n\n_${e.example}_` : e.translation,
  }));
}

function cardBox(
  doc: PDFKit.PDFDocument,
  x: number,
  y: number,
  w: number,
  h: number,
  md: string,
  side: string,
): void {
  doc
    .save()
    .dash(3, { space: 3 })
    .lineWidth(0.5)
    .rect(x, y, w, h)
    .stroke(C.border)
    .undash()
    .restore();
  doc
    .font("regular")
    .fontSize(7)
    .fillColor(C.muted)
    .text(side, x + 8, y + 6, { width: w - 16, lineBreak: false });
  const body = plainText(md);
  let size = 12;
  doc.font("regular");
  while (size > 7 && doc.fontSize(size).heightOfString(body, { width: w - 24 }) > h - 30)
    size -= 0.5;
  const th = Math.min(h - 30, doc.heightOfString(body, { width: w - 24 }));
  doc.fillColor(C.text).text(body, x + 12, y + (h - th) / 2 + 4, {
    width: w - 24,
    height: h - 26,
    align: "center",
    ellipsis: true,
  });
}

async function cardSheetPdf(obj: Deck | Vocab): Promise<Uint8Array> {
  const doc = newDoc(obj.title, { margin: 28, autoFirstPage: false });
  const cards = cardsOf(obj);
  const per = COLS * ROWS;
  for (let start = 0; start < Math.max(cards.length, 1); start += per) {
    const batch = cards.slice(start, start + per);
    for (const side of ["front", "back"] as const) {
      doc.addPage();
      const m = 28;
      const w = (doc.page.width - m * 2) / COLS;
      const h = (doc.page.height - m * 2 - 14) / ROWS;
      doc
        .font("regular")
        .fontSize(8)
        .fillColor(C.muted)
        .text(
          `${obj.title} · ${side === "front" ? "Fronts" : "Backs (print double-sided, flip on the long edge)"} · ${Math.floor(start / per) + 1}`,
          m,
          m - 16,
          { width: doc.page.width - m * 2, lineBreak: false },
        );
      batch.forEach((c, i) => {
        const row = Math.floor(i / COLS);
        // Backs are mirrored left-right so each back lands behind its front.
        const col = side === "front" ? i % COLS : COLS - 1 - (i % COLS);
        cardBox(
          doc,
          m + col * w,
          m + row * h,
          w,
          h,
          side === "front" ? c.front : c.back,
          side === "front" ? `${start + i + 1}` : `${start + i + 1} · answer`,
        );
      });
    }
  }
  return finish(doc);
}

/* ------------------------------------------------------------------ mind map */

async function mindmapPdf(obj: Mindmap): Promise<Uint8Array> {
  const measureDoc = newDoc(obj.title);
  const { svg, width, height } = mindmapSvg(obj.root, {
    fontFamily: "Geist",
    measure: (text, size, bold) =>
      measureDoc
        .font(bold ? "bold" : "regular")
        .fontSize(size)
        .widthOfString(text),
  });
  measureDoc.end();
  const m = 36;
  const header = 30;
  // Landscape A4 at least; bigger maps get a bigger page (prints scaled to fit).
  const pageW = Math.max(842, width + m * 2);
  const pageH = Math.max(595, height + m * 2 + header);
  const doc = newDoc(obj.title, { size: [pageW, pageH], margin: m });
  doc
    .font("bold")
    .fontSize(14)
    .fillColor(C.text)
    .text(obj.title, m, m - 6);
  // Small maps are scaled up (at most 1.6×) to fill the page; big pages already fit.
  const scale = Math.max(
    1,
    Math.min(1.6, (pageW - m * 2) / width, (pageH - m * 2 - header) / height),
  );
  const x = m + (pageW - m * 2 - width * scale) / 2;
  const y = m + header + (pageH - m * 2 - header - height * scale) / 2;
  SVGtoPDF(doc, svg, x, y, {
    width: width * scale,
    height: height * scale,
    assumePt: true,
    fontCallback: (_family, bold, italic) => (bold ? "bold" : italic ? "italic" : "regular"),
  });
  return finish(doc);
}

/* ------------------------------------------------------------------ quiz */

function answerText(q: Quiz["questions"][number]): string {
  const opt = (i: number) => `${String.fromCharCode(65 + i)}) ${plainText(q.options?.[i] ?? "")}`;
  if (q.kind === "single" && typeof q.answer === "number") return opt(q.answer);
  if (q.kind === "multi" && Array.isArray(q.answer)) return q.answer.map(opt).join(", ");
  if (q.kind === "truefalse") return q.answer === true ? "True" : "False";
  return plainText(String(q.answer));
}

async function quizPdf(obj: Quiz): Promise<Uint8Array> {
  const doc = newDoc(obj.title);
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  title(doc, obj.title, `${obj.questions.length} questions · Name: ______________________`);
  obj.questions.forEach((q, n) => {
    ensureSpace(doc, 90);
    const y = doc.y;
    doc
      .font("bold")
      .fontSize(11)
      .fillColor(C.text)
      .text(`${n + 1}.`, left, y, { width: 22 });
    doc.y = y;
    richText(doc, q.prompt, { x: left + 22, width: width - 22 });
    doc.moveDown(0.4);
    const hint = q.kind === "multi" ? "Select all that apply." : null;
    if (hint) {
      doc
        .font("italic")
        .fontSize(9)
        .fillColor(C.muted)
        .text(hint, left + 22, doc.y);
      doc.moveDown(0.2);
    }
    const options = q.kind === "truefalse" ? ["True", "False"] : (q.options ?? []);
    if (q.kind === "short") {
      for (let l = 0; l < 2; l++) {
        doc.moveDown(1.2);
        doc
          .moveTo(left + 22, doc.y)
          .lineTo(left + width, doc.y)
          .lineWidth(0.5)
          .stroke(C.border);
      }
      doc.moveDown(0.6);
    } else
      options.forEach((o, i) => {
        ensureSpace(doc, 18);
        const oy = doc.y;
        if (q.kind === "multi")
          doc
            .lineWidth(0.8)
            .rect(left + 24, oy + 2, 9, 9)
            .stroke(C.muted);
        else
          doc
            .lineWidth(0.8)
            .circle(left + 28.5, oy + 6.5, 4.5)
            .stroke(C.muted);
        doc.y = oy;
        richText(doc, `${q.kind === "truefalse" ? "" : `${String.fromCharCode(65 + i)})  `}${o}`, {
          x: left + 40,
          width: width - 40,
          size: 10.5,
        });
        doc.moveDown(0.25);
      });
    doc.moveDown(0.8);
  });
  doc.addPage();
  title(doc, "Answer key", obj.title);
  obj.questions.forEach((q, n) => {
    ensureSpace(doc, 40);
    richText(doc, `**${n + 1}.** ${answerText(q)}`, { size: 10.5 });
    if (q.explanation)
      richText(doc, q.explanation, { size: 9.5, color: C.muted, x: left + 16, width: width - 16 });
    doc.moveDown(0.5);
  });
  pageNumbers(doc, obj.title);
  return finish(doc);
}

/* ------------------------------------------------------------- math worksheet */

/** Problems per template on a worksheet. */
export const WORKSHEET_PER_TEMPLATE = 2;

async function mathPdf(obj: MathGenerator, seed: number): Promise<Uint8Array> {
  const doc = newDoc(obj.title);
  const left = doc.page.margins.left;
  const width = doc.page.width - left - doc.page.margins.right;
  // Fresh numbers per export; the answer key is computed from the same instances.
  const problems = obj.templates.flatMap((tpl, i) =>
    Array.from({ length: WORKSHEET_PER_TEMPLATE }, (_, k) => {
      try {
        return [{ tpl, inst: generateInstance(tpl, seed + i * 97 + k) }];
      } catch {
        return [];
      }
    }).flat(),
  );
  title(doc, obj.title, `${problems.length} problems · Name: ______________________`);
  problems.forEach(({ inst }, n) => {
    ensureSpace(doc, 70);
    const y = doc.y;
    doc
      .font("bold")
      .fontSize(11)
      .fillColor(C.text)
      .text(`${n + 1}.`, left, y, { width: 22 });
    doc.y = y;
    richText(doc, inst.question, { x: left + 22, width: width - 22 });
    doc.moveDown(1.4);
    doc
      .moveTo(left + 22, doc.y)
      .lineTo(left + width * 0.6, doc.y)
      .lineWidth(0.5)
      .stroke(C.border);
    doc.moveDown(0.9);
  });
  doc.addPage();
  title(doc, "Answer key", obj.title);
  problems.forEach(({ tpl, inst }, n) => {
    ensureSpace(doc, 30);
    const value = formatNumber(inst.answer, tpl.decimals);
    richText(doc, `**${n + 1}.** ${value}${tpl.unit ? ` ${tpl.unit}` : ""}`, { size: 10.5 });
    doc.moveDown(0.3);
  });
  pageNumbers(doc, obj.title);
  return finish(doc);
}

/* ------------------------------------------------------------------ entry */

export async function exportPdf(
  obj: LearningObject,
  seed: number = Math.floor(Math.random() * 2 ** 31),
): Promise<Uint8Array> {
  switch (obj.type) {
    case "math_generator":
      return mathPdf(obj, seed);
    case "sheet":
      return sheetPdf(obj);
    case "deck":
    case "vocab":
      return cardSheetPdf(obj);
    case "mindmap":
      return mindmapPdf(obj);
    case "quiz":
      return quizPdf(obj);
    default:
      throw new Error(`PDF export isn't available for ${obj.type} objects.`);
  }
}
