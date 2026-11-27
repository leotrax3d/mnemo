import { DeckCardSchema, SrsStateSchema, createScheduler } from "@mnemo/core";
import { describe, expect, it } from "vitest";
import { ankiFieldToMarkdown, ankiState, importApkg } from "./anki.js";
import { extractDocx } from "./docx.js";
import { csvToCards, importNotion, notionTitle, parseCsv } from "./notion.js";
import { makeApkg, makeDocx, makeZip } from "./testing/make-files.js";

const NOW = new Date("2026-03-01T12:00:00Z");

describe("importApkg", () => {
  const apkg = makeApkg([
    {
      model: "basic",
      fields: ["<b>Mitochondria</b>", "Powerhouse of the cell"],
      tags: "bio cells",
    },
    {
      model: "reversed",
      deck: "Spanish::Verbs",
      fields: ["hablar", "to speak"],
      cards: [
        // Review card: due day 59 after crt (2026-03-01), 10 day interval, ease 250%.
        { ord: 0, type: 2, queue: 2, due: 59, ivl: 10, factor: 2500, reps: 5, lapses: 1 },
        // Anki FSRS memory state in `data`.
        {
          ord: 1,
          type: 2,
          queue: 2,
          due: 70,
          ivl: 21,
          factor: 2500,
          reps: 4,
          lapses: 0,
          data: '{"s":23.5,"d":4.2}',
        },
      ],
    },
    { model: "cloze", fields: ["The {{c1::nucleus}} holds {{c2::DNA}}", "Extra info"] },
    { model: "basic", fields: ['<img src="cell.png"> What is this?', "A cell [sound:x.mp3]"] },
    { model: "basic", fields: ["", "no front"] },
  ]);

  it("maps notes to cards, decks and FSRS states", () => {
    const r = importApkg(apkg, NOW);
    expect(r.notes).toBe(5);
    expect(r.decks.map((d) => d.name).sort()).toEqual(["Default", "Spanish › Verbs"]);
    const all = r.decks.flatMap((d) => d.cards);
    expect(all).toHaveLength(4);
    for (const c of all)
      expect(DeckCardSchema.safeParse({ id: "abcdefghij", ...c.card }).success).toBe(true);

    const basic = all.find((c) => c.card.front.includes("Mitochondria"));
    expect(basic?.card).toMatchObject({
      kind: "basic",
      front: "**Mitochondria**",
      back: "Powerhouse of the cell",
    });
    expect(basic?.tags).toEqual(["bio", "cells"]);
    expect(basic?.states).toEqual([]);

    const rev = all.find((c) => c.card.front === "hablar");
    expect(rev?.card.kind).toBe("reverse");
    expect(rev?.states.map((s) => s.direction)).toEqual(["fwd", "rev"]);
    const fwd = rev?.states[0]?.state;
    expect(fwd?.phase).toBe("review");
    expect(fwd?.due.slice(0, 10)).toBe("2026-03-01");
    expect(fwd?.stability).toBe(10);
    expect(fwd?.lapses).toBe(1);
    expect(rev?.states[1]?.state).toMatchObject({ stability: 23.5, difficulty: 4.2 });
    expect(r.scheduled).toBe(2);

    const cloze = all.find((c) => c.card.kind === "cloze");
    expect(cloze?.card.front).toBe("The {{c1::nucleus}} holds {{c2::DNA}}");
    expect(cloze?.card.extra).toBe("Extra info");

    const media = all.find((c) => c.card.front.includes("What is this"));
    expect(media?.card.front).toContain("[Image: cell.png]");
    expect(r.mediaSkipped).toBe(2);
    expect(r.warnings.join(" ")).toMatch(/2 images or sounds/);
  });

  it("produces states the scheduler accepts", () => {
    const r = importApkg(apkg, NOW);
    const state = r.decks.flatMap((d) => d.cards).flatMap((c) => c.states)[0]?.state;
    expect(state).toBeDefined();
    if (!state) return;
    const next = createScheduler().grade(state, "good", NOW);
    expect(SrsStateSchema.safeParse(next.state).success).toBe(true);
    expect(new Date(next.state.due).getTime()).toBeGreaterThan(NOW.getTime());
  });

  it("treats new and learning cards sensibly", () => {
    const base = { nid: 1, did: 1, ord: 0, ivl: 0, factor: 0, lapses: 0 };
    expect(ankiState({ ...base, type: 0, queue: 0, due: 3, reps: 0 }, NOW, NOW)).toBeNull();
    const learning = ankiState(
      { ...base, type: 1, queue: 1, due: NOW.getTime() / 1000 + 600, reps: 1 },
      NOW,
      NOW,
    );
    expect(learning?.phase).toBe("learning");
    expect(new Date(learning?.due ?? 0).getTime()).toBe(NOW.getTime() + 600_000);
  });

  it("rejects files that aren't Anki packages", () => {
    expect(() => importApkg(new TextEncoder().encode("nope"))).toThrow(/valid zip/);
    expect(() => importApkg(makeZip({ "a.txt": "x" }))).toThrow(/no collection/);
  });

  it("keeps cloze braces and strips sound tags in fields", () => {
    const media = { skipped: 0 };
    expect(ankiFieldToMarkdown("<div>{{c1::<i>H2O</i>}} is water</div>[sound:a.mp3]", media)).toBe(
      "{{c1::*H2O*}} is water",
    );
    expect(media.skipped).toBe(1);
  });
});

describe("importNotion", () => {
  it("reads pages, databases and nested zips", () => {
    const inner = makeZip({
      "Biology 0123456789abcdef0123456789abcdef.md":
        "# Biology\n\nCells are small. See [Genetics](Genetics%20fedcba9876543210fedcba9876543210.md).\n\n![](img/a.png)",
      "Vocab 0123456789abcdef0123456789abcdef.csv":
        "Term,Definition,Notes\nosmosis,water moves,\n,missing,\n",
      "Vocab 0123456789abcdef0123456789abcdef_all.csv":
        "Term,Definition,Notes\nosmosis,water moves,\ndiffusion,particles spread,slow\n,missing,\n",
      "Notes.html":
        "<html><head><title>Notes</title></head><body><h1>Notes</h1><p>Hello <b>world</b></p></body></html>",
    });
    const r = importNotion(makeZip({ "Export-1.zip": inner }));
    expect(r.pages.map((p) => p.title).sort()).toEqual(["Biology", "Notes"]);
    const bio = r.pages.find((p) => p.title === "Biology");
    expect(bio?.markdown).toContain("See Genetics.");
    expect(bio?.markdown).not.toContain(".md)");
    expect(bio?.markdown).not.toContain("img/a.png");
    expect(r.databases).toHaveLength(1);
    expect(r.databases[0]?.title).toBe("Vocab");
    expect(r.databases[0]?.cards).toEqual([
      { kind: "basic", front: "osmosis", back: "water moves" },
      { kind: "basic", front: "diffusion", back: "particles spread" },
    ]);
    expect(r.warnings.join(" ")).toMatch(/1 rows/);
  });

  it("imports a single CSV and uses other columns as the back", () => {
    const r = importNotion(
      new TextEncoder().encode('Name,Tags,Info\nATP,"energy, cell","carries ""energy"""\n'),
      "Facts.csv",
    );
    expect(r.databases[0]?.cards[0]).toEqual({
      kind: "basic",
      front: "ATP",
      back: '**Tags:** energy, cell\n**Info:** carries "energy"',
    });
  });

  it("parses CSV edge cases", () => {
    expect(parseCsv('﻿a,b\r\n"x\ny","z"\n')).toEqual([
      ["a", "b"],
      ["x\ny", "z"],
    ]);
    expect(csvToCards("only\nx").cards).toEqual([]);
    expect(notionTitle("dir/My Page 0123456789abcdef0123456789abcdef.md")).toBe("My Page");
  });

  it("rejects an export without content", () => {
    expect(() => importNotion(makeZip({ "x.png": "bin" }))).toThrow(/No Markdown/);
  });
});

describe("extractDocx (OneNote / Word)", () => {
  it("converts headings and paragraphs", async () => {
    const r = await extractDocx(
      makeDocx([{ text: "Photosynthesis", heading: true }, { text: "Light becomes sugar." }]),
      "Lecture.docx",
    );
    expect(r.title).toBe("Photosynthesis");
    expect(r.markdown).toBe("# Photosynthesis\n\nLight becomes sugar.");
  });

  it("titles a document without headings by its file name", async () => {
    const r = await extractDocx(makeDocx([{ text: "Just text." }]), "Notes.docx");
    expect(r.markdown).toBe("# Notes\n\nJust text.");
  });

  it("rejects other files", async () => {
    await expect(extractDocx(new TextEncoder().encode("x"))).rejects.toThrow(/Word/);
  });
});
