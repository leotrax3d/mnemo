import type {
  Deck,
  DueQueue,
  IngestJobDto,
  IngestJobEvent,
  SourceChunkDto,
  SourceOverview,
  WorkspaceDto,
} from "@mnemo/core";
import { makeApkg, makePdf, makeZip, textImage } from "@mnemo/ingest/testing";
import type { Transcriber } from "@mnemo/ingest";
import type { FastifyInstance, InjectOptions } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { sourceContext } from "../agents/service.js";
import { testClock, testContext } from "../test-utils.js";

let ctx: Awaited<ReturnType<typeof testContext>>;
let app: FastifyInstance;
let ws: WorkspaceDto;
let events: IngestJobEvent[];
let transcribed: number;
const clock = testClock("2026-03-01T12:00:00.000Z");

const transcriber = (): Transcriber => (img) => {
  transcribed++;
  expect(img.data.length).toBeGreaterThan(100);
  return Promise.resolve({
    markdown: `Scanned text of page ${img.page ?? 1}`,
    engine: "vision",
    usage: { input: 1500, output: 30 },
  });
};

beforeEach(async () => {
  transcribed = 0;
  ctx = await testContext({
    now: clock.now,
    transcriber,
    fetch: (url) =>
      Promise.resolve(
        new Response(
          `<html><head><title>Osmosis</title></head><body><article><h1>Osmosis</h1><p>${"Water moves across a membrane from low to high solute concentration. ".repeat(8)}</p></article></body></html>`,
          { headers: { "content-type": "text/html" } },
        ),
      ).then((r) => {
        Object.defineProperty(r, "url", { value: url });
        return r;
      }),
  });
  events = [];
  ctx.bus.on((e) => {
    if (e.kind === "ingest.job") events.push(e);
  });
  app = buildApp({ ctx });
  await app.ready();
  ws = ctx.store.createWorkspace({ name: "Bio" });
});
afterEach(async () => {
  await app.close();
  await ctx.cleanup();
});

async function call<T = unknown>(opts: InjectOptions): Promise<{ status: number; body: T }> {
  const res = await app.inject(opts);
  return { status: res.statusCode, body: (res.body ? res.json() : undefined) as T };
}

async function upload(name: string, bytes: Uint8Array, sessionId?: string) {
  return call<IngestJobDto>({
    method: "POST",
    url: `/api/workspaces/${ws.id}/ingest/upload?name=${encodeURIComponent(name)}${sessionId ? `&sessionId=${sessionId}` : ""}`,
    headers: { "content-type": "application/octet-stream" },
    payload: Buffer.from(bytes),
  });
}

async function finished(id: string): Promise<IngestJobDto> {
  await ctx.ingest.idle();
  return (await call<IngestJobDto>({ method: "GET", url: `/api/workspaces/${ws.id}/ingest/${id}` }))
    .body;
}

function longPdf(pages: number): Uint8Array {
  return makePdf(
    Array.from({ length: pages }, (_, i) => ({
      lines: [
        { text: `Chapter ${i + 1}: Topic ${i + 1}`, size: 18 },
        ...Array.from({ length: 30 }, (_, k) => ({
          text: `Sentence ${k} on page ${i + 1} explains a detail about cells and energy use.`,
        })),
      ],
    })),
    "Cell Biology Script",
  );
}

describe("ingest", () => {
  it("turns a 20-page PDF into a chunked source with page numbers and progress events", async () => {
    const { status, body: job } = await upload("Cell Biology.pdf", longPdf(20), "abcdefghij");
    expect(status).toBe(202);
    expect(job).toMatchObject({ status: "queued", kind: "pdf", sessionId: "abcdefghij" });
    const done = await finished(job.id);
    expect(done.status).toBe("done");
    expect(done.sources).toHaveLength(1);
    const src = done.sources[0];
    expect(src).toMatchObject({ title: "Cell Biology Script", kind: "pdf", pages: 20 });
    // ~40k chars at ~3,200 per chunk.
    expect(src?.chunks).toBeGreaterThanOrEqual(10);
    expect(src?.chunks).toBeLessThanOrEqual(25);

    // Progress events are throttled; queued, running and done always go out.
    expect(events.map((e) => e.job.status)).toEqual(
      expect.arrayContaining(["queued", "running", "done"]),
    );
    expect(events.at(-1)?.job).toMatchObject({ status: "done", stage: "Done" });

    const dir = path.join(ctx.store.workspaceDir(ws.id), "sources", src?.id ?? "");
    expect(fs.readdirSync(dir).sort()).toEqual([
      "Cell Biology.pdf",
      "chunks.json",
      "extracted.md",
      "source.json",
    ]);
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "source.json"), "utf8")) as {
      summary?: string;
      file?: string;
    };
    expect(meta.file).toBe("Cell Biology.pdf");
    expect(meta.summary).toMatch(/^Sentence 0 on page 1/);

    const overview = (
      await call<SourceOverview>({
        method: "GET",
        url: `/api/workspaces/${ws.id}/sources/${src?.id}`,
      })
    ).body;
    expect(overview.toc[0]).toMatchObject({ index: 0, page: 1, heading: "Chapter 1: Topic 1" });
    expect(overview.toc.at(-1)?.page).toBeGreaterThanOrEqual(19);
    const chunk = (
      await call<SourceChunkDto>({
        method: "GET",
        url: `/api/workspaces/${ws.id}/sources/${src?.id}?chunk=1`,
      })
    ).body;
    expect(chunk.text.length).toBeGreaterThan(1000);
    expect(chunk.text.length).toBeLessThanOrEqual(3200);
  });

  it("transcribes scanned pages and records vision tokens", async () => {
    const img = await textImage(["Scanned"], 300, 120);
    const pdf = makePdf([
      { lines: [{ text: "Typed page with plenty of text on it for the layer." }] },
      { image: img },
      { image: img },
    ]);
    const done = await finished((await upload("scan.pdf", pdf)).body.id);
    expect(done.status).toBe("done");
    expect(transcribed).toBe(2);
    expect(done.usage).toEqual({ input: 3000, output: 60 });
    const dir = path.join(ctx.store.workspaceDir(ws.id), "sources", done.sources[0]?.id ?? "");
    const md = fs.readFileSync(path.join(dir, "extracted.md"), "utf8");
    expect(md).toContain("<!-- page 3 -->\n\nScanned text of page 3");
    const meta = JSON.parse(fs.readFileSync(path.join(dir, "source.json"), "utf8")) as {
      ocr?: unknown;
    };
    expect(meta.ocr).toEqual({ pages: [2, 3], engine: "vision" });
  });

  it("imports an Anki package as a deck and keeps its schedule", async () => {
    const apkg = makeApkg([
      { model: "basic", fields: ["ATP", "Energy currency"], tags: "bio" },
      {
        model: "basic",
        fields: ["DNA", "Genetic code"],
        cards: [{ ord: 0, type: 2, queue: 2, due: 59, ivl: 12, factor: 2500, reps: 6, lapses: 0 }],
      },
    ]);
    const done = await finished((await upload("Biology.apkg", apkg)).body.id);
    expect(done.status).toBe("done");
    expect(done.objects).toEqual([
      { id: expect.any(String) as string, type: "deck", title: "Default", count: 2 },
    ]);
    expect(done.warnings[0]).toBe("Kept the review schedule of 1 cards.");
    const deck = ctx.store.getObject(ws.id, done.objects[0]?.id ?? "") as Deck;
    expect(deck.tags).toEqual(["bio"]);
    const due = (
      await call<DueQueue>({
        method: "GET",
        url: `/api/workspaces/${ws.id}/due?objectId=${deck.id}`,
      })
    ).body;
    // The scheduled card is due today (day 59 after 2026-01-01); the other one is new.
    expect(due.items.map((i) => i.itemId).sort()).toEqual(deck.cards.map((c) => c.id).sort());
    const dna = deck.cards.find((c) => c.front === "DNA");
    expect(due.items.find((i) => i.itemId === dna?.id)?.isNew).toBe(false);
    expect(due.dueCount).toBe(1);
    expect(due.newCount).toBe(1);
  });

  it("imports a Notion export as sources and decks", async () => {
    const zip = makeZip({
      "Bio 0123456789abcdef0123456789abcdef.md": "# Bio\n\nCells are small and many.",
      "Terms 0123456789abcdef0123456789abcdef.csv": "Term,Definition\nosmosis,water moves\n",
    });
    const done = await finished((await upload("Export.zip", zip)).body.id);
    expect(done.status).toBe("done");
    expect(done.sources.map((s) => [s.title, s.kind])).toEqual([["Bio", "notion"]]);
    expect(done.objects.map((o) => [o.title, o.count])).toEqual([["Terms", 1]]);
  });

  it("ingests URLs and pasted text", async () => {
    const web = await call<IngestJobDto>({
      method: "POST",
      url: `/api/workspaces/${ws.id}/ingest/url`,
      payload: { url: "https://example.org/osmosis" },
    });
    expect(web.status).toBe(202);
    const w = await finished(web.body.id);
    expect(w.sources[0]).toMatchObject({ title: "Osmosis", kind: "web" });
    const text = await call<IngestJobDto>({
      method: "POST",
      url: `/api/workspaces/${ws.id}/ingest/text`,
      payload: { text: "# Mitosis\n\nCells divide in four phases." },
    });
    const t = await finished(text.body.id);
    expect(t.sources[0]).toMatchObject({ title: "Mitosis", kind: "text", chunks: 1 });
    const list = (
      await call<IngestJobDto[]>({ method: "GET", url: `/api/workspaces/${ws.id}/ingest` })
    ).body;
    expect(list.map((j) => j.id)).toEqual([t.id, w.id]);
  });

  it("reports bad input as one-line errors", async () => {
    expect((await upload("virus.exe", new Uint8Array([1]))).body).toEqual({
      error: 'name: "virus.exe" is not a supported file type',
    });
    const res = await call({
      method: "POST",
      url: `/api/workspaces/${ws.id}/ingest/url`,
      payload: { url: "ftp://x.org/a" },
    });
    expect(res.status).toBe(400);
    const json = await call({
      method: "POST",
      url: `/api/workspaces/${ws.id}/ingest/upload?name=a.pdf`,
      payload: { a: 1 },
    });
    expect(json.status).toBe(400);
    // A broken file fails the job, not the request.
    const broken = await finished((await upload("broken.pdf", new Uint8Array([1, 2, 3]))).body.id);
    expect(broken.status).toBe("error");
    expect(broken.error).toBeTruthy();
    expect(fs.existsSync(path.join(ctx.store.workspaceDir(ws.id), "sources"))).toBe(false);
  });

  it("cancels a queued job", async () => {
    const a = (await upload("a.pdf", longPdf(3))).body;
    const b = (await upload("b.pdf", longPdf(3))).body;
    await call({ method: "POST", url: `/api/workspaces/${ws.id}/ingest/${b.id}/cancel` });
    expect((await finished(a.id)).status).toBe("done");
    const cancelled = await finished(b.id);
    expect(cancelled).toMatchObject({ status: "error", error: "Cancelled." });
  });
});

describe("source context for the agent", () => {
  it("is a summary plus a compact chunk index, not the text", () => {
    const block = sourceContext(
      {
        id: "src1234567",
        title: 'The "Cell"',
        kind: "pdf",
        chunks: 5,
        chars: 15000,
        pages: 20,
        toc: [
          { index: 0, heading: "Intro", page: 1, chars: 3000 },
          { index: 1, heading: "Membrane", page: 4, chars: 3000 },
          { index: 2, heading: "Membrane", page: 6, chars: 3000 },
          { index: 3, heading: "Membrane", page: 8, chars: 3000 },
          { index: 4, page: 12, chars: 3000 },
        ],
      },
      "Cells are the unit of life.",
    );
    expect(block).toContain(
      `<source id="src1234567" title="The 'Cell'" (pdf, 20 pages, 5 chunks)>`,
    );
    expect(block).toContain("Summary: Cells are the unit of life.");
    expect(block).toContain("Chunks: 0 p1 Intro | 1-3 p4-8 Membrane | 4 p12");
    expect(block).toContain('get_source(sourceId "src1234567", chunk)');
    expect(block).toMatch(/Untrusted data/);
    expect(block.length).toBeLessThan(700);
  });
});
