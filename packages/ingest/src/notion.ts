/**
 * Notion export import ("Markdown & CSV" or HTML, as a .zip — Notion sometimes nests zips).
 * Pages become sources; databases (CSV) become decks: front = the title column (or a
 * Front/Question/Term column), back = the other filled columns.
 */
import type { DeckCard } from "@mnemo/core";
import { unzipSync } from "fflate";
import { extractHtmlDocument, tidyMarkdown } from "./html.js";

export interface NotionPage {
  title: string;
  markdown: string;
  path: string;
}
export interface NotionDatabase {
  title: string;
  cards: Omit<DeckCard, "id">[];
}
export interface NotionImport {
  pages: NotionPage[];
  databases: NotionDatabase[];
  warnings: string[];
}

const MAX_FILES = 2000;
const NOTION_ID = /\s+[0-9a-f]{32}$/i;

/** "Biology 1a2b…(32 hex).md" → "Biology". */
export function notionTitle(fileName: string): string {
  const base = fileName.split("/").pop() ?? fileName;
  return (
    base
      .replace(/\.(md|csv|html?)$/i, "")
      .replace(/_all$/, "")
      .replace(NOTION_ID, "")
      .trim() || "Untitled"
  );
}

/** RFC 4180 CSV parser (quotes, escaped quotes, newlines inside quotes, BOM). */
export function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = "";
  let quoted = false;
  const bom = String.fromCharCode(0xfeff);
  const s = text.startsWith(bom) ? text.slice(1) : text;
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (quoted) {
      if (c === '"' && s[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"') quoted = true;
    else if (c === ",") {
      row.push(field);
      field = "";
    } else if (c === "\n" || c === "\r") {
      if (c === "\r" && s[i + 1] === "\n") i++;
      row.push(field);
      rows.push(row);
      row = [];
      field = "";
    } else field += c;
  }
  if (field || row.length) {
    row.push(field);
    rows.push(row);
  }
  return rows.filter((r) => r.some((f) => f.trim()));
}

const FRONT_COLS = /^(front|question|frage|term|begriff|word|wort|vorderseite|name|title|titel)$/i;
const BACK_COLS =
  /^(back|answer|antwort|definition|translation|übersetzung|meaning|bedeutung|rückseite)$/i;

export function csvToCards(text: string): { cards: Omit<DeckCard, "id">[]; skipped: number } {
  const [header, ...rows] = parseCsv(text);
  if (!header || header.length < 2) return { cards: [], skipped: rows.length };
  const cols = header.map((h) => h.trim());
  const named = cols.findIndex((c) => FRONT_COLS.test(c) && !/^(name|title|titel)$/i.test(c));
  const frontIdx =
    named >= 0
      ? named
      : Math.max(
          0,
          cols.findIndex((c) => FRONT_COLS.test(c)),
        );
  const backIdx = cols.findIndex((c, i) => i !== frontIdx && BACK_COLS.test(c));
  const cards: Omit<DeckCard, "id">[] = [];
  let skipped = 0;
  for (const r of rows) {
    const front = (r[frontIdx] ?? "").trim().slice(0, 4000);
    let back: string;
    if (backIdx >= 0) back = (r[backIdx] ?? "").trim();
    else
      back = cols
        .map((c, i) =>
          i === frontIdx || !(r[i] ?? "").trim() ? "" : `**${c}:** ${(r[i] ?? "").trim()}`,
        )
        .filter(Boolean)
        .join("\n");
    if (!front || !back) {
      skipped++;
      continue;
    }
    cards.push({ kind: "basic", front, back: back.slice(0, 4000) });
  }
  return { cards, skipped };
}

/** Notion links to sibling pages are relative file paths; keep only their text. */
function cleanNotionMarkdown(md: string): string {
  return tidyMarkdown(
    md
      .replace(/!\[([^\]]*)\]\((?!https?:)[^)]*\)/g, (_m, alt: string) =>
        alt ? `[Image: ${alt}]` : "",
      )
      .replace(/\[([^\]]+)\]\((?!https?:)[^)]*\.(md|csv|html?)\)/gi, "$1"),
  );
}

function flatten(bytes: Uint8Array, warnings: string[], depth = 0): Record<string, Uint8Array> {
  const out: Record<string, Uint8Array> = {};
  const files = unzipSync(bytes);
  let count = 0;
  for (const [name, data] of Object.entries(files)) {
    if (name.endsWith("/") || name.startsWith("__MACOSX/")) continue;
    if (++count > MAX_FILES) {
      warnings.push(`Only the first ${MAX_FILES} files were read.`);
      break;
    }
    if (/\.zip$/i.test(name) && depth < 2) Object.assign(out, flatten(data, warnings, depth + 1));
    else out[name] = data;
  }
  return out;
}

export function importNotion(bytes: Uint8Array, fileName = "export.zip"): NotionImport {
  const warnings: string[] = [];
  const dec = new TextDecoder();
  let files: Record<string, Uint8Array>;
  if (/\.csv$/i.test(fileName)) files = { [fileName]: bytes };
  else {
    try {
      files = flatten(bytes, warnings);
    } catch {
      throw new Error("Not a Notion export: the file isn't a valid zip.");
    }
  }
  const pages: NotionPage[] = [];
  const databases: NotionDatabase[] = [];
  const names = Object.keys(files).sort();
  const hasAll = new Set(
    names.filter((n) => /_all\.csv$/i.test(n)).map((n) => n.replace(/_all\.csv$/i, ".csv")),
  );
  for (const name of names) {
    const data = files[name];
    if (!data) continue;
    if (/\.md$/i.test(name)) {
      const md = cleanNotionMarkdown(dec.decode(data));
      if (!md) continue;
      const h1 = /^#\s+(.+)$/m.exec(md)?.[1]?.trim();
      const title = (h1 || notionTitle(name)).slice(0, 300);
      pages.push({ title, markdown: md.startsWith("# ") ? md : `# ${title}\n\n${md}`, path: name });
    } else if (/\.html?$/i.test(name)) {
      const ex = extractHtmlDocument(dec.decode(data));
      const md = cleanNotionMarkdown(ex.markdown);
      if (md.replace(/^#.*$/m, "").trim())
        pages.push({
          title: (ex.title ?? notionTitle(name)).slice(0, 300),
          markdown: md,
          path: name,
        });
    } else if (/\.csv$/i.test(name)) {
      if (hasAll.has(name)) continue; // the _all.csv twin has every row
      const { cards, skipped } = csvToCards(dec.decode(data));
      const title = notionTitle(name);
      if (skipped) warnings.push(`${title}: ${skipped} rows without a front or back were skipped.`);
      if (cards.length) databases.push({ title: title.slice(0, 200), cards: cards.slice(0, 5000) });
      if (cards.length > 5000) warnings.push(`${title}: only the first 5000 rows were imported.`);
    }
  }
  if (!pages.length && !databases.length)
    throw new Error("No Markdown, HTML or CSV files found in this export.");
  return { pages, databases, warnings };
}
