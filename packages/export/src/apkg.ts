/**
 * Anki `.apkg` export. Writes a legacy schema-11 `collection.anki2` (what Anki's "Support older
 * Anki versions" export produces; every Anki since 2.1 imports it). One Anki deck per Mnemo
 * object; deck cards and vocab entries become notes of four Mnemo note types. Note GUIDs are
 * derived from object + item IDs, so importing an updated export updates notes instead of
 * duplicating them. FSRS state goes along: due date, interval, reps, lapses and the FSRS memory
 * (`data: {"s","d"}`), which Anki's FSRS reads.
 */
import {
  clozeGaps,
  type Deck,
  type DeckCard,
  type Direction,
  type SrsState,
  type Vocab,
} from "@mnemo/core";
import Database from "better-sqlite3";
import { strToU8, zipSync } from "fflate";
import crypto from "node:crypto";
import { escapeHtml, markdownToHtml } from "./markdown-html.js";

const DAY_MS = 86_400_000;

export interface ExportUnitState {
  itemId: string;
  direction: Direction;
  state: SrsState;
}

export interface ApkgInput {
  objects: (Deck | Vocab)[];
  /** FSRS state per object id. Units without a state are exported as new cards. */
  states?: ReadonlyMap<string, readonly ExportUnitState[]>;
  now?: Date;
}

export interface ApkgResult {
  bytes: Uint8Array;
  notes: number;
  cards: number;
  scheduled: number;
}

const SCHEMA = `
CREATE TABLE col (id integer primary key, crt integer not null, mod integer not null,
  scm integer not null, ver integer not null, dty integer not null, usn integer not null,
  ls integer not null, conf text not null, models text not null, decks text not null,
  dconf text not null, tags text not null);
CREATE TABLE notes (id integer primary key, guid text not null, mid integer not null,
  mod integer not null, usn integer not null, tags text not null, flds text not null,
  sfld integer not null, csum integer not null, flags integer not null, data text not null);
CREATE TABLE cards (id integer primary key, nid integer not null, did integer not null,
  ord integer not null, mod integer not null, usn integer not null, type integer not null,
  queue integer not null, due integer not null, ivl integer not null, factor integer not null,
  reps integer not null, lapses integer not null, left integer not null, odue integer not null,
  odid integer not null, flags integer not null, data text not null);
CREATE TABLE revlog (id integer primary key, cid integer not null, usn integer not null,
  ease integer not null, ivl integer not null, lastIvl integer not null, factor integer not null,
  time integer not null, type integer not null);
CREATE TABLE graves (usn integer not null, oid integer not null, type integer not null);
CREATE INDEX ix_notes_usn on notes (usn);
CREATE INDEX ix_cards_usn on cards (usn);
CREATE INDEX ix_revlog_usn on revlog (usn);
CREATE INDEX ix_cards_nid on cards (nid);
CREATE INDEX ix_cards_sched on cards (did, queue, due);
CREATE INDEX ix_revlog_cid on revlog (cid);
CREATE INDEX ix_notes_csum on notes (csum);
`;

const CSS =
  ".card { font-family: system-ui, sans-serif; font-size: 20px; text-align: center; color: black; background-color: white; }\n.extra { font-size: 15px; color: #71717a; }";

interface ModelDef {
  id: number;
  name: string;
  cloze: boolean;
  fields: string[];
  templates: { name: string; qfmt: string; afmt: string }[];
}

const EXTRA = "{{#Extra}}<br><br><div class=extra>{{Extra}}</div>{{/Extra}}";
const HINT = "{{#Hint}}<br>{{hint:Hint}}{{/Hint}}";
const MODELS = {
  basic: {
    id: 1_700_000_000_001,
    name: "Mnemo Basic",
    cloze: false,
    fields: ["Front", "Back", "Hint", "Extra"],
    templates: [
      { name: "Card 1", qfmt: `{{Front}}${HINT}`, afmt: `{{Front}}<hr id=answer>{{Back}}${EXTRA}` },
    ],
  },
  reverse: {
    id: 1_700_000_000_002,
    name: "Mnemo Basic (and reversed card)",
    cloze: false,
    fields: ["Front", "Back", "Hint", "Extra"],
    templates: [
      { name: "Card 1", qfmt: `{{Front}}${HINT}`, afmt: `{{Front}}<hr id=answer>{{Back}}${EXTRA}` },
      { name: "Card 2", qfmt: "{{Back}}", afmt: `{{Back}}<hr id=answer>{{Front}}${EXTRA}` },
    ],
  },
  cloze: {
    id: 1_700_000_000_003,
    name: "Mnemo Cloze",
    cloze: true,
    fields: ["Text", "Back Extra", "Hint", "Extra"],
    templates: [
      {
        name: "Cloze",
        qfmt: `{{cloze:Text}}${HINT}`,
        afmt: `{{cloze:Text}}{{#Back Extra}}<br><br>{{Back Extra}}{{/Back Extra}}${EXTRA}`,
      },
    ],
  },
  vocab: {
    id: 1_700_000_000_004,
    name: "Mnemo Vocab",
    cloze: false,
    fields: ["Front", "Back", "Example", "Extra"],
    templates: [
      {
        name: "Forward",
        qfmt: "{{Front}}",
        afmt:
          "{{Front}}<hr id=answer>{{Back}}{{#Example}}<br><br><i>{{Example}}</i>{{/Example}}" +
          EXTRA,
      },
      {
        name: "Reverse",
        qfmt: "{{Back}}",
        afmt:
          "{{Back}}<hr id=answer>{{Front}}{{#Example}}<br><br><i>{{Example}}</i>{{/Example}}" +
          EXTRA,
      },
    ],
  },
} satisfies Record<string, ModelDef>;

function modelJson(m: ModelDef, deckId: number, nowSec: number) {
  return {
    id: m.id,
    name: m.name,
    type: m.cloze ? 1 : 0,
    mod: nowSec,
    usn: -1,
    sortf: 0,
    did: deckId,
    tmpls: m.templates.map((t, ord) => ({
      name: t.name,
      ord,
      qfmt: t.qfmt,
      afmt: t.afmt,
      did: null,
      bqfmt: "",
      bafmt: "",
    })),
    flds: m.fields.map((name, ord) => ({
      name,
      ord,
      sticky: false,
      rtl: false,
      font: "Arial",
      size: 20,
      media: [],
    })),
    css: CSS,
    latexPre:
      "\\documentclass[12pt]{article}\n\\special{papersize=3in,5in}\n\\usepackage[utf8]{inputenc}\n\\usepackage{amssymb,amsmath}\n\\pagestyle{empty}\n\\setlength{\\parindent}{0in}\n\\begin{document}\n",
    latexPost: "\\end{document}",
    latexsvg: false,
    req: m.templates.map((_t, ord) => [ord, "any", [ord === 0 || m.cloze ? 0 : 1]]),
    tags: [],
    vers: [],
  };
}

function deckJson(id: number, name: string, nowSec: number) {
  return {
    id,
    name,
    desc: "",
    mod: nowSec,
    usn: -1,
    collapsed: false,
    browserCollapsed: false,
    dyn: 0,
    conf: 1,
    extendNew: 0,
    extendRev: 0,
    newToday: [0, 0],
    revToday: [0, 0],
    lrnToday: [0, 0],
    timeToday: [0, 0],
  };
}

const DCONF = {
  "1": {
    id: 1,
    mod: 0,
    name: "Default",
    usn: 0,
    maxTaken: 60,
    autoplay: true,
    timer: 0,
    replayq: true,
    dyn: false,
    new: {
      bury: false,
      delays: [1, 10],
      initialFactor: 2500,
      ints: [1, 4, 0],
      order: 1,
      perDay: 20,
    },
    lapse: { delays: [10], leechAction: 1, leechFails: 8, minInt: 1, mult: 0 },
    rev: { bury: false, ease4: 1.3, ivlFct: 1, maxIvl: 36500, perDay: 200, hardFactor: 1.2 },
  },
};

function stripHtml(s: string): string {
  return s
    .replace(/<[^>]*>/g, "")
    .replace(/&nbsp;/g, " ")
    .trim();
}

function checksum(sortField: string): number {
  return parseInt(
    crypto.createHash("sha1").update(stripHtml(sortField)).digest("hex").slice(0, 8),
    16,
  );
}

function guid(objectId: string, itemId: string): string {
  return crypto
    .createHash("sha1")
    .update(`mnemo:${objectId}:${itemId}`)
    .digest("base64url")
    .slice(0, 10);
}

/** Anki tags: no spaces. */
function ankiTags(tags: readonly string[]): string {
  const clean = tags.map((t) => t.trim().replace(/\s+/g, "_")).filter(Boolean);
  return clean.length ? ` ${clean.join(" ")} ` : "";
}

/** Anki's day starts at 4 a.m. local time. */
function dayStart(d: Date): Date {
  const out = new Date(d);
  if (out.getHours() < 4) out.setDate(out.getDate() - 1);
  out.setHours(4, 0, 0, 0);
  return out;
}

/** Difficulty 1-10 → Anki ease (the inverse of the importer's mapping). */
function easeFactor(difficulty: number): number {
  const d = Math.min(10, Math.max(1, difficulty));
  return Math.round(1300 + ((10 - d) / 9) * 2200);
}

interface CardSched {
  type: number;
  queue: number;
  due: number;
  ivl: number;
  factor: number;
  reps: number;
  lapses: number;
  left: number;
  data: string;
}

function schedule(state: SrsState | undefined, crt: Date, newPos: number): CardSched {
  if (!state || state.phase === "new" || state.reps === 0)
    return {
      type: 0,
      queue: 0,
      due: newPos,
      ivl: 0,
      factor: 0,
      reps: 0,
      lapses: 0,
      left: 0,
      data: "",
    };
  const due = new Date(state.due);
  const data = JSON.stringify({
    s: Number(state.stability.toFixed(4)),
    d: Number(state.difficulty.toFixed(4)),
  });
  const base = {
    factor: easeFactor(state.difficulty),
    reps: state.reps,
    lapses: state.lapses,
    data,
  };
  if (state.phase === "review") {
    const days = Math.round((dayStart(due).getTime() - crt.getTime()) / DAY_MS);
    return {
      ...base,
      type: 2,
      queue: 2,
      due: days,
      ivl: Math.max(1, Math.round(state.scheduledDays)),
      left: 0,
    };
  }
  // learning / relearning: due is a Unix timestamp (seconds).
  return {
    ...base,
    type: state.phase === "relearning" ? 3 : 1,
    queue: 1,
    due: Math.floor(due.getTime() / 1000),
    ivl: state.phase === "relearning" ? Math.max(1, Math.round(state.scheduledDays)) : 0,
    left: 1001,
  };
}

const html = (md: string | undefined) => (md ? markdownToHtml(md) : "");

function deckFields(card: DeckCard): { model: ModelDef; fields: string[]; ords: number[] } {
  if (card.kind === "cloze") {
    const nums = [...new Set(clozeGaps(card.front).map((g) => g.n))].sort((a, b) => a - b);
    return {
      model: MODELS.cloze,
      fields: [html(card.front), html(card.back), escapeHtml(card.hint ?? ""), html(card.extra)],
      ords: nums.length ? nums.map((n) => n - 1) : [0],
    };
  }
  return {
    model: card.kind === "reverse" ? MODELS.reverse : MODELS.basic,
    fields: [html(card.front), html(card.back), escapeHtml(card.hint ?? ""), html(card.extra)],
    ords: card.kind === "reverse" ? [0, 1] : [0],
  };
}

const GENDER_LABEL = { m: "m.", f: "f.", n: "n.", c: "c." } as const;

export function exportApkg(input: ApkgInput): ApkgResult {
  const now = input.now ?? new Date();
  const nowSec = Math.floor(now.getTime() / 1000);
  const crt = dayStart(now);
  const db = new Database(":memory:");
  db.exec(SCHEMA);
  const decks: Record<string, unknown> = { "1": deckJson(1, "Default", nowSec) };
  const usedNames = new Set<string>(["Default"]);
  const insNote = db.prepare("INSERT INTO notes VALUES (?, ?, ?, ?, -1, ?, ?, ?, ?, 0, '')");
  const insCard = db.prepare(
    "INSERT INTO cards VALUES (?, ?, ?, ?, ?, -1, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, ?)",
  );
  let id = now.getTime();
  let notes = 0;
  let cards = 0;
  let scheduled = 0;
  let newPos = 1;
  const usedModels = new Set<ModelDef>();

  input.objects.forEach((obj, i) => {
    const did = now.getTime() + 1000 + i;
    let name = obj.title.replace(/::/g, ":").trim() || "Mnemo";
    for (let n = 2; usedNames.has(name); n++) name = `${obj.title} (${n})`;
    usedNames.add(name);
    decks[String(did)] = deckJson(did, name, nowSec);
    const states = new Map(
      (input.states?.get(obj.id) ?? []).map((s) => [`${s.itemId}:${s.direction}`, s.state]),
    );
    const tags = ankiTags(obj.tags);
    const items =
      obj.type === "deck"
        ? obj.cards.map((c) => ({ itemId: c.id, ...deckFields(c) }))
        : obj.entries.map((e) => ({
            itemId: e.id,
            model: MODELS.vocab as ModelDef,
            fields: [
              escapeHtml(e.gender ? `${e.term} (${GENDER_LABEL[e.gender]})` : e.term),
              escapeHtml(e.translation),
              html(e.example),
              html(e.notes),
            ],
            ords: [0, 1],
          }));
    for (const item of items) {
      usedModels.add(item.model);
      const nid = id++;
      insNote.run(
        nid,
        guid(obj.id, item.itemId),
        item.model.id,
        nowSec,
        tags,
        item.fields.join("\u001f"),
        stripHtml(item.fields[0] ?? ""),
        checksum(item.fields[0] ?? ""),
      );
      notes++;
      item.ords.forEach((ord, k) => {
        // Mnemo schedules a cloze note as one unit: its state goes to the first deletion.
        const direction: Direction = !item.model.cloze && ord === 1 ? "rev" : "fwd";
        const state =
          item.model.cloze && k > 0 ? undefined : states.get(`${item.itemId}:${direction}`);
        const s = schedule(state, crt, newPos);
        if (s.type === 0) newPos++;
        else scheduled++;
        insCard.run(
          id++,
          nid,
          did,
          ord,
          nowSec,
          s.type,
          s.queue,
          s.due,
          s.ivl,
          s.factor,
          s.reps,
          s.lapses,
          s.left,
          s.data,
        );
        cards++;
      });
    }
  });

  const firstDeck = Number(Object.keys(decks)[1] ?? 1);
  const models = Object.fromEntries(
    [...usedModels].map((m) => [String(m.id), modelJson(m, firstDeck, nowSec)]),
  );
  const conf = {
    activeDecks: [1],
    curDeck: 1,
    newSpread: 0,
    collapseTime: 1200,
    timeLim: 0,
    estTimes: true,
    dueCounts: true,
    curModel: null,
    nextPos: newPos,
    sortType: "noteFld",
    sortBackwards: false,
    addToCur: true,
    schedVer: 2,
  };
  db.prepare("INSERT INTO col VALUES (1, ?, ?, ?, 11, 0, 0, 0, ?, ?, ?, ?, '{}')").run(
    Math.floor(crt.getTime() / 1000),
    now.getTime(),
    now.getTime(),
    JSON.stringify(conf),
    JSON.stringify(models),
    JSON.stringify(decks),
    JSON.stringify(DCONF),
  );
  const collection = new Uint8Array(db.serialize());
  db.close();
  const bytes = zipSync({ "collection.anki2": collection, media: strToU8("{}") });
  return { bytes, notes, cards, scheduled };
}
