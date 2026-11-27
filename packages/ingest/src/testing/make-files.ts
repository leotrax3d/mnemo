/** Test fixtures: small Anki packages, Word documents and Notion exports built in memory. */
import Database from "better-sqlite3";
import { strToU8, zipSync } from "fflate";

export interface FixtureNote {
  model: "basic" | "reversed" | "cloze";
  fields: string[];
  tags?: string;
  deck?: "Default" | "Spanish::Verbs";
  /** Per card ord: Anki scheduling columns. */
  cards?: {
    ord: number;
    type: number;
    queue: number;
    due: number;
    ivl: number;
    factor: number;
    reps: number;
    lapses: number;
    data?: string;
  }[];
}

/** A legacy (schema 11) `collection.anki2` inside a zip, as "Support older Anki versions" exports. */
export function makeApkg(notes: FixtureNote[], crt = Date.UTC(2026, 0, 1) / 1000): Uint8Array {
  const db = new Database(":memory:");
  db.exec(`
    CREATE TABLE col (id INTEGER PRIMARY KEY, crt INTEGER, models TEXT, decks TEXT);
    CREATE TABLE notes (id INTEGER PRIMARY KEY, mid INTEGER, flds TEXT, tags TEXT);
    CREATE TABLE cards (id INTEGER PRIMARY KEY, nid INTEGER, did INTEGER, ord INTEGER, type INTEGER,
      queue INTEGER, due INTEGER, ivl INTEGER, factor INTEGER, reps INTEGER, lapses INTEGER, data TEXT);
  `);
  const models = {
    "1": { name: "Basic", type: 0, tmpls: [{}] },
    "2": { name: "Basic (and reversed card)", type: 0, tmpls: [{}, {}] },
    "3": { name: "Cloze", type: 1, tmpls: [{}] },
  };
  const decks = { "1": { name: "Default" }, "2": { name: "Spanish::Verbs" } };
  db.prepare("INSERT INTO col VALUES (1, ?, ?, ?)").run(
    crt,
    JSON.stringify(models),
    JSON.stringify(decks),
  );
  const mid = { basic: 1, reversed: 2, cloze: 3 } as const;
  let cardId = 1;
  notes.forEach((n, i) => {
    const nid = 1000 + i;
    db.prepare("INSERT INTO notes VALUES (?, ?, ?, ?)").run(
      nid,
      mid[n.model],
      n.fields.join("\u001f"),
      n.tags ?? "",
    );
    const cards = n.cards ?? [
      { ord: 0, type: 0, queue: 0, due: i, ivl: 0, factor: 0, reps: 0, lapses: 0 },
    ];
    for (const c of cards) {
      db.prepare("INSERT INTO cards VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)").run(
        cardId++,
        nid,
        n.deck === "Spanish::Verbs" ? 2 : 1,
        c.ord,
        c.type,
        c.queue,
        c.due,
        c.ivl,
        c.factor,
        c.reps,
        c.lapses,
        c.data ?? "",
      );
    }
  });
  const bytes = db.serialize();
  db.close();
  return zipSync({ "collection.anki2": new Uint8Array(bytes), media: strToU8("{}") });
}

/** Minimal valid .docx with the given paragraphs (style "Heading1" for headings). */
export function makeDocx(paras: { text: string; heading?: boolean }[]): Uint8Array {
  const body = paras
    .map((p) =>
      p.heading
        ? `<w:p><w:pPr><w:pStyle w:val="Heading1"/></w:pPr><w:r><w:t>${p.text}</w:t></w:r></w:p>`
        : `<w:p><w:r><w:t xml:space="preserve">${p.text}</w:t></w:r></w:p>`,
    )
    .join("");
  const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  return zipSync({
    "[Content_Types].xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/></Types>`,
    ),
    "_rels/.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>`,
    ),
    "word/_rels/document.xml.rels": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/></Relationships>`,
    ),
    "word/styles.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:styles ${W}><w:style w:type="paragraph" w:styleId="Heading1"><w:name w:val="heading 1"/></w:style></w:styles>`,
    ),
    "word/document.xml": strToU8(
      `<?xml version="1.0" encoding="UTF-8"?><w:document ${W}><w:body>${body}</w:body></w:document>`,
    ),
  });
}

export function makeZip(files: Record<string, string | Uint8Array>): Uint8Array {
  return zipSync(
    Object.fromEntries(
      Object.entries(files).map(([k, v]) => [k, typeof v === "string" ? strToU8(v) : v]),
    ),
  );
}
