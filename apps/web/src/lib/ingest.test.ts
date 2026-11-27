import type { IngestJobDto } from "@mnemo/core";
import { beforeEach, describe, expect, it } from "vitest";
import { useIngest } from "@/stores/ingest";
import {
  LONG_PASTE,
  classifyPaste,
  jobMeta,
  jobPercent,
  jobTitle,
  readySources,
  rejectFile,
} from "./ingest";

const base: IngestJobDto = {
  id: "j1",
  workspaceId: "ws1",
  name: "Bio.pdf",
  kind: "pdf",
  status: "queued",
  stage: "Waiting",
  sources: [],
  objects: [],
  warnings: [],
  createdAt: "2026-11-27T09:00:00Z",
};
const src = (id: string, extra: object = {}) => ({
  id,
  title: `Source ${id}`,
  kind: "pdf" as const,
  chunks: 14,
  chars: 40000,
  ...extra,
});

describe("classifyPaste", () => {
  it("treats a lone link as a URL to ingest", () => {
    expect(classifyPaste("  https://example.org/a?b=1 ")).toEqual({
      kind: "url",
      url: "https://example.org/a?b=1",
    });
    expect(classifyPaste("see https://example.org")).toBeNull();
    expect(classifyPaste("ftp://example.org")).toBeNull();
  });

  it("turns very long text into a source and leaves normal text alone", () => {
    expect(classifyPaste("x".repeat(LONG_PASTE + 1))).toEqual({ kind: "long-text" });
    expect(classifyPaste("a normal question")).toBeNull();
  });
});

describe("rejectFile", () => {
  it("checks type, size and emptiness", () => {
    expect(rejectFile({ name: "a.pdf", size: 10 })).toBeNull();
    expect(rejectFile({ name: "a.exe", size: 10 })).toMatch(/isn't supported/);
    expect(rejectFile({ name: "a.pdf", size: 200 * 1024 * 1024 })).toMatch(/100 MB/);
    expect(rejectFile({ name: "a.pdf", size: 0 })).toMatch(/empty/);
  });
});

describe("job display", () => {
  it("shows progress while running", () => {
    const running = {
      ...base,
      status: "running" as const,
      stage: "Reading page 3 of 20",
      progress: { done: 2, total: 20 },
    };
    expect(jobMeta(running)).toBe("Reading page 3 of 20");
    expect(jobPercent(running)).toBe(10);
    expect(jobPercent({ ...running, progress: undefined } as IngestJobDto)).toBeNull();
    expect(jobMeta(base)).toBe("Waiting…");
  });

  it("summarizes results", () => {
    const done = { ...base, status: "done" as const, sources: [src("s1", { pages: 20 })] };
    expect(jobMeta(done)).toBe("PDF · 20 pages · 14 chunks");
    expect(jobTitle(done)).toBe("Source s1");
    const anki = {
      ...base,
      kind: "anki" as const,
      status: "done" as const,
      objects: [
        { id: "d1", type: "deck" as const, title: "A", count: 10 },
        { id: "d2", type: "deck" as const, title: "B", count: 5 },
      ],
    };
    expect(jobMeta(anki)).toBe("Anki · 2 decks, 15 cards");
    expect(jobTitle(anki)).toBe("Bio.pdf");
    expect(jobMeta({ ...base, status: "error", error: "Not a PDF" })).toBe("Not a PDF");
  });

  it("sends only finished sources, once each", () => {
    const done = { ...base, status: "done" as const, sources: [src("s1"), src("s2")] };
    const running = { ...base, id: "j2", status: "running" as const, sources: [src("s3")] };
    expect(readySources([done, running, undefined, done])).toEqual(["s1", "s2"]);
  });
});

describe("ingest store", () => {
  beforeEach(() => useIngest.setState({ jobs: {}, attached: {} }));

  it("ignores stale snapshots and tracks attachments per workspace", () => {
    const s = useIngest.getState();
    s.upsert({ ...base, status: "running", stage: "Reading page 1 of 2" });
    // The POST answer (queued) arriving after the first event must not roll it back.
    s.upsert(base);
    expect(useIngest.getState().jobs.j1?.status).toBe("running");
    s.upsert({ ...base, status: "done", stage: "Done" });
    expect(useIngest.getState().jobs.j1?.status).toBe("done");

    s.attach("ws1", "j1");
    s.attach("ws1", "j1");
    s.attach("ws2", "j9");
    expect(useIngest.getState().attached).toEqual({ ws1: ["j1"], ws2: ["j9"] });
    s.detach("ws1", "j1");
    s.clear("ws2");
    expect(useIngest.getState().attached).toEqual({ ws1: [], ws2: [] });
  });
});
