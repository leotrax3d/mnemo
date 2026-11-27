import {
  LearningObjectSchema,
  createScheduler,
  type Deck,
  type LearningObject,
  type Mindmap,
  type Quiz,
  type Sheet,
  type Vocab,
} from "@mnemo/core";
import { fixture } from "@mnemo/core/fixtures";
import { extractPdf, importApkg } from "@mnemo/ingest";
import Database from "better-sqlite3";
import { unzipSync } from "fflate";
import { describe, expect, it } from "vitest";
import {
  exportApkg,
  exportPdf,
  inlineSpans,
  markdownToHtml,
  mindmapSvg,
  plainText,
} from "./index.js";

const NOW = new Date("2026-11-27T10:00:00Z");
const meta = {
  tags: ["bio", "cell cycle"],
  sourceRefs: [],
  createdAt: NOW.toISOString(),
  updatedAt: NOW.toISOString(),
};

const deck: Deck = {
  ...meta,
  id: "deck1",
  type: "deck",
  title: "Cell Biology",
  cards: [
    {
      id: "c1",
      kind: "basic",
      front: "What does the **mitochondrion** do?",
      back: "Makes ATP",
      hint: "energy",
    },
    {
      id: "c2",
      kind: "reverse",
      front: "Osmosis",
      back: "Diffusion of water across a membrane",
      extra: "See chapter 3",
    },
    {
      id: "c3",
      kind: "cloze",
      front: "{{c1::Ribosomes}} build {{c2::proteins}}",
      back: "Both in the cytoplasm",
    },
    { id: "c4", kind: "basic", front: "Energy of a photon", back: "$E = h \\nu$" },
  ],
};

const vocab: Vocab = {
  ...meta,
  id: "voc1",
  type: "vocab",
  title: "Spanish verbs",
  langFrom: "es",
  langTo: "en",
  entries: [
    { id: "e1", term: "comer", translation: "to eat", example: "Como pan." },
    { id: "e2", term: "casa", translation: "house", gender: "f" },
  ],
};

function graded(): Map<
  string,
  {
    itemId: string;
    direction: "fwd" | "rev";
    state: ReturnType<ReturnType<typeof createScheduler>["grade"]>["state"];
  }[]
> {
  const s = createScheduler({ enableFuzz: false });
  const first = s.grade(
    s.initial(new Date("2026-11-01T09:00:00Z")),
    "good",
    new Date("2026-11-01T09:00:00Z"),
  ).state;
  const review = s.grade(first, "good", new Date("2026-11-05T09:00:00Z")).state;
  return new Map([["deck1", [{ itemId: "c1", direction: "fwd" as const, state: review }]]]);
}

describe("apkg export", () => {
  it("writes a collection Anki can read: note types, decks, cards per direction and cloze gap", () => {
    const res = exportApkg({ objects: [deck, vocab], now: NOW });
    expect(res).toMatchObject({ notes: 6, cards: 10, scheduled: 0 });
    const files = unzipSync(res.bytes);
    expect(Object.keys(files).sort()).toEqual(["collection.anki2", "media"]);
    const db = new Database(Buffer.from(files["collection.anki2"] ?? new Uint8Array()), {
      readonly: true,
    });
    const col = db.prepare("SELECT ver, models, decks FROM col").get() as {
      ver: number;
      models: string;
      decks: string;
    };
    expect(col.ver).toBe(11);
    const models = Object.values(
      JSON.parse(col.models) as Record<string, { name: string; flds: unknown[] }>,
    );
    expect(models.map((m) => m.name).sort()).toEqual([
      "Mnemo Basic",
      "Mnemo Basic (and reversed card)",
      "Mnemo Cloze",
      "Mnemo Vocab",
    ]);
    const decks = Object.values(JSON.parse(col.decks) as Record<string, { name: string }>).map(
      (d) => d.name,
    );
    expect(decks).toEqual(["Default", "Cell Biology", "Spanish verbs"]);
    const cloze = db
      .prepare(
        "SELECT ord FROM cards c JOIN notes n ON n.id = c.nid WHERE n.flds LIKE 'Ribosomes%' OR n.flds LIKE '{{c1::Ribosomes%' ORDER BY ord",
      )
      .all();
    expect(cloze).toEqual([{ ord: 0 }, { ord: 1 }]);
    const tags = db.prepare("SELECT DISTINCT tags FROM notes").all();
    expect(tags).toEqual([{ tags: " bio cell_cycle " }]);
    db.close();
  });

  it("round-trips through our importer: kinds, fields, hint, math, tags and FSRS state", () => {
    const states = graded();
    const res = exportApkg({ objects: [deck], states, now: NOW });
    expect(res.scheduled).toBe(1);
    const back = importApkg(res.bytes, NOW);
    expect(back.decks).toHaveLength(1);
    const d = back.decks[0];
    expect(d?.name).toBe("Cell Biology");
    const cards = d?.cards.map((c) => c.card) ?? [];
    expect(cards).toEqual([
      {
        kind: "basic",
        front: "What does the **mitochondrion** do?",
        back: "Makes ATP",
        hint: "energy",
      },
      {
        kind: "reverse",
        front: "Osmosis",
        back: "Diffusion of water across a membrane",
        extra: "See chapter 3",
      },
      {
        kind: "cloze",
        front: "{{c1::Ribosomes}} build {{c2::proteins}}",
        back: "Both in the cytoplasm",
      },
      { kind: "basic", front: "Energy of a photon", back: "$E = h \\nu$" },
    ]);
    expect(d?.cards[0]?.tags).toEqual(["bio", "cell_cycle"]);
    const original = states.get("deck1")?.[0]?.state;
    const imported = d?.cards[0]?.states[0];
    expect(imported?.direction).toBe("fwd");
    expect(imported?.state.phase).toBe("review");
    expect(imported?.state.stability).toBeCloseTo(original?.stability ?? 0, 3);
    expect(imported?.state.difficulty).toBeCloseTo(original?.difficulty ?? 0, 3);
    expect(imported?.state.reps).toBe(original?.reps);
    // Same calendar day (Anki stores review due dates as day numbers).
    expect(imported?.state.due.slice(0, 10)).toBe(
      new Date(original?.due ?? 0).toISOString().slice(0, 10),
    );
    // Unreviewed cards stay new.
    expect(d?.cards[1]?.states).toEqual([]);
  });

  it("vocab entries become two-way cards", () => {
    const back = importApkg(exportApkg({ objects: [vocab], now: NOW }).bytes, NOW);
    expect(back.decks[0]?.cards.map((c) => c.card)).toEqual([
      { kind: "reverse", front: "comer", back: "to eat", extra: "Como pan." },
      { kind: "reverse", front: "casa (f.)", back: "house" },
    ]);
  });

  it("gives notes stable GUIDs so re-imports update instead of duplicating", () => {
    const guids = (bytes: Uint8Array) => {
      const db = new Database(
        Buffer.from(unzipSync(bytes)["collection.anki2"] ?? new Uint8Array()),
      );
      const rows = db.prepare("SELECT guid FROM notes ORDER BY guid").all();
      db.close();
      return rows;
    };
    expect(guids(exportApkg({ objects: [deck], now: NOW }).bytes)).toEqual(
      guids(exportApkg({ objects: [deck], now: new Date("2027-01-01T00:00:00Z") }).bytes),
    );
  });
});

describe("markdown helpers", () => {
  it("converts card Markdown to Anki HTML with MathJax", () => {
    expect(markdownToHtml("**ATP** <b>\n- a\n- b")).toBe("<b>ATP</b> &lt;b&gt;<br>- a<br>- b");
    expect(markdownToHtml("- a\n- *b*")).toBe("<ul><li>a</li><li><i>b</i></li></ul>");
    expect(markdownToHtml("$x^2$ and $$\\int f$$")).toBe("\\(x^2\\) and \\[\\int f\\]");
  });

  it("splits inline spans for the PDF", () => {
    expect(inlineSpans("a **b** `c` $d$ *e* [f](http://x)")).toEqual([
      { text: "a ", font: "regular" },
      { text: "b", font: "bold" },
      { text: " ", font: "regular" },
      { text: "c", font: "mono" },
      { text: " ", font: "regular" },
      { text: "d", font: "mono" },
      { text: " ", font: "regular" },
      { text: "e", font: "italic" },
      { text: " ", font: "regular" },
      { text: "f", font: "regular" },
    ]);
    expect(plainText("## Title\n- **x** y")).toBe("Title\nx y");
  });
});

async function pdfText(obj: LearningObject) {
  const bytes = await exportPdf(obj);
  expect(Buffer.from(bytes.slice(0, 5)).toString()).toBe("%PDF-");
  return extractPdf(bytes);
}

describe("pdf export", () => {
  it("prints a sheet with headings, lists, callouts, tables and code", async () => {
    const sheet: Sheet = {
      ...meta,
      id: "sh1",
      type: "sheet",
      title: "Mitosis",
      sections: [
        {
          id: "s1",
          heading: "Phases",
          markdown:
            "Cells divide in **four** phases.\n\n1. Prophase\n2. Metaphase\n\n> [!TIP]\n> Remember PMAT.\n\n| Phase | Key event |\n|---|---|\n| Anaphase | Chromatids separate |\n\n```mermaid\ngraph LR; A-->B\n```\n\n$$E=mc^2$$",
        },
      ],
    };
    const res = await pdfText(sheet);
    for (const s of [
      "Mitosis",
      "Phases",
      "four",
      "Prophase",
      "TIP",
      "Remember PMAT.",
      "Chromatids separate",
      "Diagram (mermaid source)",
      "E=mc^2",
    ])
      expect(res.markdown).toContain(s);
  });

  it("prints card sheets: fronts then mirrored backs", async () => {
    const res = await pdfText(deck);
    expect(res.pages).toBe(2);
    expect(res.markdown).toContain("What does the mitochondrion do?");
    expect(res.markdown).toContain("Makes ATP");
    expect(res.markdown).toContain("[…] build […]");
    expect(res.markdown).toMatch(/print double-sided/);
  });

  it("prints vocab, mind map and quiz fixtures", async () => {
    for (const type of ["vocab", "mindmap", "quiz"] as const) {
      const obj = LearningObjectSchema.parse(fixture(type));
      const res = await pdfText(obj);
      expect(res.pages).toBeGreaterThan(0);
      expect(res.markdown).toContain(obj.title);
      if (type === "quiz") {
        expect(res.markdown).toContain("Answer key");
        expect(res.markdown).toContain((obj as Quiz).questions[0]?.prompt.slice(0, 20) ?? "");
      }
      if (type === "mindmap") expect(res.markdown).toContain((obj as Mindmap).root.label);
    }
  });

  it("lays out mind maps left to right", () => {
    const { svg, width, height } = mindmapSvg(
      {
        id: "r",
        label: "Root",
        children: [
          { id: "a", label: "A", children: [] },
          { id: "b", label: "B & C", children: [] },
        ],
      },
      { measure: (t, size) => t.length * size * 0.5 },
    );
    expect(width).toBeGreaterThan(0);
    expect(height).toBeGreaterThan(0);
    expect(svg).toContain("B &amp; C");
    expect((svg.match(/<path /g) ?? []).length).toBe(2);
  });

  it("refuses animation", async () => {
    await expect(exportPdf(LearningObjectSchema.parse(fixture("animation")))).rejects.toThrow(
      /isn't available/,
    );
  });
});
