/**
 * Anki `.apkg` / `.colpkg` import. Reads the collection (legacy `collection.anki2`/`.anki21`, or
 * the zstd-compressed `collection.anki21b`), turns notes into Mnemo deck cards (one Mnemo deck
 * per Anki deck) and maps each card's scheduling to an FSRS state: Anki's own FSRS memory state
 * when present, otherwise stability ≈ interval and difficulty from the ease factor.
 * Media (images, audio) isn't imported; the card keeps the image's file name as a note.
 */
import { SrsStateSchema, type DeckCard, type SrsState } from "@mnemo/core";
import Database from "better-sqlite3";
import { unzipSync } from "fflate";
import zlib from "node:zlib";
import { htmlFragmentToMarkdown } from "./html.js";

const DAY_MS = 86_400_000;
export const MAX_DECK_CARDS = 5000;
const MAX_SIDE = 4000;

export type AnkiCard = Omit<DeckCard, "id">;
export interface AnkiUnitState {
  direction: "fwd" | "rev";
  state: SrsState;
}
export interface AnkiImportedCard {
  card: AnkiCard;
  states: AnkiUnitState[];
  tags: string[];
}
export interface AnkiDeck {
  name: string;
  cards: AnkiImportedCard[];
}
export interface AnkiImport {
  decks: AnkiDeck[];
  notes: number;
  scheduled: number;
  mediaSkipped: number;
  warnings: string[];
}

interface NoteType {
  name: string;
  cloze: boolean;
  templates: number;
  /** Field names by position (lower case), when the collection has them. */
  fields: string[];
}

interface CardRow {
  nid: number;
  did: number;
  ord: number;
  type: number;
  queue: number;
  due: number;
  ivl: number;
  factor: number;
  reps: number;
  lapses: number;
  data?: string | null;
}

function zstd(buf: Uint8Array): Uint8Array {
  const fn = (zlib as unknown as { zstdDecompressSync?: (b: Uint8Array) => Buffer })
    .zstdDecompressSync;
  if (!fn)
    throw new Error(
      "This Anki export needs Node.js 22.15+ (zstd). Export with 'Support older Anki versions' instead.",
    );
  return new Uint8Array(fn(buf));
}

function openCollection(files: Record<string, Uint8Array>): Database.Database {
  const order = ["collection.anki21b", "collection.anki21", "collection.anki2"];
  for (const name of order) {
    const raw = files[name];
    if (!raw) continue;
    const bytes = name.endsWith("b") ? zstd(raw) : raw;
    const db = new Database(Buffer.from(bytes), { readonly: true });
    // Newer Anki writes a stub legacy collection that only says "please update".
    const notes = (db.prepare("SELECT count(*) AS n FROM notes").get() as { n: number }).n;
    const stub =
      notes <= 1 &&
      name !== "collection.anki21b" &&
      Boolean(files["collection.anki21b"]) &&
      String(
        (db.prepare("SELECT flds FROM notes LIMIT 1").get() as { flds?: string } | undefined)
          ?.flds ?? "",
      ).includes("update");
    if (!stub) return db;
    db.close();
  }
  throw new Error("Not an Anki package: no collection inside.");
}

function hasTable(db: Database.Database, name: string): boolean {
  return Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?").get(name));
}

/** First protobuf field (varint) of NotetypeConfig is `kind`: 1 = cloze. */
function protoKindIsCloze(config: Buffer | null | undefined): boolean {
  return Boolean(config && config.length >= 2 && config[0] === 0x08 && config[1] === 0x01);
}

function loadNoteTypes(db: Database.Database): Map<number, NoteType> {
  const out = new Map<number, NoteType>();
  if (hasTable(db, "notetypes")) {
    const counts = new Map<number, number>();
    const names = new Map<number, string[]>();
    if (hasTable(db, "fields"))
      for (const r of db.prepare("SELECT ntid, ord, name FROM fields ORDER BY ntid, ord").all() as {
        ntid: number;
        ord: number;
        name: string;
      }[]) {
        const list = names.get(r.ntid) ?? [];
        list[r.ord] = r.name.toLowerCase();
        names.set(r.ntid, list);
      }
    for (const r of db.prepare("SELECT ntid, count(*) AS n FROM templates GROUP BY ntid").all() as {
      ntid: number;
      n: number;
    }[])
      counts.set(r.ntid, r.n);
    for (const r of db.prepare("SELECT id, name, config FROM notetypes").all() as {
      id: number;
      name: string;
      config: Buffer;
    }[])
      out.set(r.id, {
        name: r.name,
        cloze: protoKindIsCloze(r.config),
        templates: counts.get(r.id) ?? 1,
        fields: names.get(r.id) ?? [],
      });
    return out;
  }
  const row = db.prepare("SELECT models FROM col").get() as { models?: string } | undefined;
  const models = JSON.parse(row?.models || "{}") as Record<
    string,
    { name?: string; type?: number; tmpls?: unknown[]; flds?: { name?: string }[] }
  >;
  for (const [id, m] of Object.entries(models))
    out.set(Number(id), {
      name: m.name ?? "",
      cloze: m.type === 1,
      templates: m.tmpls?.length ?? 1,
      fields: (m.flds ?? []).map((f) => (f.name ?? "").toLowerCase()),
    });
  return out;
}

function loadDecks(db: Database.Database): Map<number, string> {
  const out = new Map<number, string>();
  if (hasTable(db, "decks")) {
    for (const r of db.prepare("SELECT id, name FROM decks").all() as {
      id: number;
      name: string;
    }[])
      out.set(r.id, r.name.replaceAll(String.fromCharCode(0x1f), "::"));
    return out;
  }
  const row = db.prepare("SELECT decks FROM col").get() as { decks?: string } | undefined;
  for (const [id, d] of Object.entries(
    JSON.parse(row?.decks || "{}") as Record<string, { name?: string }>,
  ))
    out.set(Number(id), d.name ?? "Default");
  return out;
}

/** Private-use character marking math placeholders (never in real text). */
const MATH_MARK = String.fromCharCode(0xe000);

export function ankiFieldToMarkdown(html: string, media: { skipped: number }): string {
  // MathJax delimiters (Anki) become KaTeX dollars (Mnemo). The TeX is kept out of Turndown,
  // which would escape its backslashes; HTML entities inside it are decoded.
  const math: string[] = [];
  const keep = (tex: string, display: boolean) => {
    const plain = tex
      .replace(/&lt;/g, "<")
      .replace(/&gt;/g, ">")
      .replace(/&nbsp;/g, " ")
      .replace(/&amp;/g, "&");
    return `${MATH_MARK}${math.push(display ? `$$${plain}$$` : `$${plain}$`) - 1}${MATH_MARK}`;
  };
  let s = html
    .replace(/\\\((.+?)\\\)/gs, (_m, tex: string) => keep(tex, false))
    .replace(/\\\[(.+?)\\\]/gs, (_m, tex: string) => keep(tex, true));
  s = s.replace(/\[sound:[^\]]+\]/g, () => {
    media.skipped++;
    return "";
  });
  s = s.replace(/<img[^>]*src=["']([^"']+)["'][^>]*>/gi, (_m, src: string) => {
    media.skipped++;
    return ` [Image: ${src}] `;
  });
  // Keep cloze braces intact: Turndown would escape nothing inside them, but HTML inside a
  // deletion is converted with the rest.
  return htmlFragmentToMarkdown(s.replace(/\{\{/g, "⦃").replace(/\}\}/g, "⦄"))
    .replace(/⦃/g, "{{")
    .replace(/⦄/g, "}}")
    .replace(/\\([[\]_*])/g, "$1")
    .replace(
      new RegExp(`${MATH_MARK}(\\d+)${MATH_MARK}`, "g"),
      (_m, i: string) => math[Number(i)] ?? "",
    )
    .trim();
}

function clip(s: string, warn: () => void): string {
  if (s.length <= MAX_SIDE) return s;
  warn();
  return `${s.slice(0, MAX_SIDE - 1)}…`;
}

/** Anki scheduling → FSRS state, or null for new cards. Exported for tests. */
export function ankiState(card: CardRow, collectionCreated: Date, now: Date): SrsState | null {
  if (card.type === 0 || card.queue === -2 || card.reps === 0) return null;
  let mem: { s?: number; d?: number };
  try {
    mem = card.data ? (JSON.parse(card.data) as { s?: number; d?: number }) : {};
  } catch {
    mem = {};
  }
  const ivl = Math.max(0, card.ivl);
  const stability = mem.s && mem.s > 0 ? mem.s : Math.max(0.5, ivl);
  const factor = card.factor > 0 ? card.factor : 2500;
  const difficulty =
    mem.d && mem.d > 0
      ? Math.min(10, Math.max(1, mem.d))
      : Math.min(10, Math.max(1, 10 - ((factor - 1300) / 2200) * 9));
  let due: Date;
  let phase: SrsState["phase"];
  if (card.type === 2) {
    phase = "review";
    // Review cards: `due` counts days since the collection was created; Anki's day starts at
    // 4 a.m. local time by default.
    due = new Date(collectionCreated);
    due.setHours(4, 0, 0, 0);
    due.setDate(due.getDate() + card.due);
  } else {
    phase = card.type === 3 ? "relearning" : "learning";
    // Learning cards: `due` is a Unix timestamp (queue 1) or a day number (queue 3).
    due = card.due > 1_000_000_000 ? new Date(card.due * 1000) : now;
  }
  if (Number.isNaN(due.getTime())) due = now;
  const last = new Date(due.getTime() - ivl * DAY_MS);
  const state = {
    due: due.toISOString(),
    stability,
    difficulty,
    elapsedDays: 0,
    scheduledDays: ivl,
    learningSteps: 0,
    reps: Math.max(1, card.reps),
    lapses: Math.max(0, card.lapses),
    phase,
    lastReview: (last.getTime() > now.getTime() ? now : last).toISOString(),
  };
  const parsed = SrsStateSchema.safeParse(state);
  return parsed.success ? parsed.data : null;
}

export function importApkg(bytes: Uint8Array, now = new Date()): AnkiImport {
  let files: Record<string, Uint8Array>;
  try {
    files = unzipSync(bytes, {
      filter: (f) => f.name.startsWith("collection.") || f.name === "media",
    });
  } catch {
    throw new Error("Not an Anki package: the file isn't a valid zip.");
  }
  const db = openCollection(files);
  const warnings: string[] = [];
  try {
    const crtRow = db.prepare("SELECT crt FROM col").get() as { crt?: number } | undefined;
    const created = new Date((crtRow?.crt ?? Math.floor(now.getTime() / 1000)) * 1000);
    const types = loadNoteTypes(db);
    const deckNames = loadDecks(db);
    const hasData = (db.prepare("PRAGMA table_info(cards)").all() as { name: string }[]).some(
      (c) => c.name === "data",
    );
    const cardRows = db
      .prepare(
        `SELECT nid, did, ord, type, queue, due, ivl, factor, reps, lapses${hasData ? ", data" : ""} FROM cards ORDER BY nid, ord`,
      )
      .all() as CardRow[];
    const byNote = new Map<number, CardRow[]>();
    for (const c of cardRows) {
      const list = byNote.get(c.nid) ?? [];
      list.push(c);
      byNote.set(c.nid, list);
    }
    const notes = db.prepare("SELECT id, mid, flds, tags FROM notes ORDER BY id").all() as {
      id: number;
      mid: number;
      flds: string;
      tags: string;
    }[];
    const media = { skipped: 0 };
    let clipped = 0;
    let scheduled = 0;
    let collapsedCloze = 0;
    const decks = new Map<string, AnkiImportedCard[]>();
    for (const n of notes) {
      const type = types.get(n.mid) ?? { name: "", cloze: false, templates: 1, fields: [] };
      const raw = n.flds.split("\u001f").map((f) => ankiFieldToMarkdown(f, media));
      // Named fields (Hint, Back Extra) map to Mnemo fields; the rest is positional.
      const named = (name: string) => {
        const i = type.fields.indexOf(name);
        return i > 0 ? i : -1;
      };
      const hintAt = named("hint");
      const backExtraAt = named("back extra");
      const hint = hintAt > 0 ? raw[hintAt] : undefined;
      const fields = raw.filter((_f, i) => i !== hintAt && i !== backExtraAt);
      const backExtra = backExtraAt > 0 ? (raw[backExtraAt] ?? "") : "";
      const cards = byNote.get(n.id) ?? [];
      const front = clip(fields[0] ?? "", () => clipped++);
      if (!front) continue;
      const isCloze = type.cloze || /\{\{c\d+::/.test(front);
      const rest = fields.slice(1).filter(Boolean);
      let card: AnkiCard;
      if (isCloze) {
        if (!/\{\{c\d+::[^}]+\}\}/.test(front)) continue;
        card = {
          kind: "cloze",
          front,
          back: clip(backExtra, () => clipped++),
          ...(rest.length ? { extra: clip(rest.join("\n\n"), () => clipped++) } : {}),
          ...(hint ? { hint: hint.slice(0, 500) } : {}),
        };
        if (cards.length > 1) collapsedCloze++;
      } else {
        const back = clip(fields[1] ?? "", () => clipped++);
        if (!back) continue;
        const reverse = type.templates >= 2 && cards.some((c) => c.ord === 1);
        const extra = fields.slice(2).filter(Boolean).join("\n\n");
        card = {
          kind: reverse ? "reverse" : "basic",
          front,
          back,
          ...(extra ? { extra: clip(extra, () => clipped++) } : {}),
          ...(hint ? { hint: hint.slice(0, 500) } : {}),
        };
      }
      const states: AnkiUnitState[] = [];
      const units = isCloze ? cards.slice(0, 1) : cards.filter((c) => c.ord <= 1);
      for (const c of units) {
        const state = ankiState(c, created, now);
        if (!state) continue;
        states.push({ direction: !isCloze && c.ord === 1 ? "rev" : "fwd", state });
        scheduled++;
      }
      const deckName = deckNames.get(cards[0]?.did ?? 1) ?? "Default";
      const tags = n.tags.trim()
        ? n.tags
            .trim()
            .split(/\s+/)
            .slice(0, 30)
            .map((t) => t.slice(0, 40))
        : [];
      const list = decks.get(deckName) ?? [];
      list.push({ card, states, tags });
      decks.set(deckName, list);
    }
    if (clipped) warnings.push(`${clipped} long fields were shortened to ${MAX_SIDE} characters.`);
    if (media.skipped) warnings.push(`${media.skipped} images or sounds were not imported.`);
    if (collapsedCloze)
      warnings.push(
        `${collapsedCloze} cloze notes with several deletions became one card each (scheduling from the first).`,
      );
    const out: AnkiDeck[] = [];
    for (const [name, cards] of decks) {
      const pretty =
        name
          .split("::")
          .map((s) => s.trim())
          .filter(Boolean)
          .join(" › ") || "Anki deck";
      for (let i = 0; i < cards.length; i += MAX_DECK_CARDS) {
        const part = cards.length > MAX_DECK_CARDS ? ` (${i / MAX_DECK_CARDS + 1})` : "";
        out.push({
          name: `${pretty}${part}`.slice(0, 200),
          cards: cards.slice(i, i + MAX_DECK_CARDS),
        });
      }
    }
    return { decks: out, notes: notes.length, scheduled, mediaSkipped: media.skipped, warnings };
  } finally {
    db.close();
  }
}
