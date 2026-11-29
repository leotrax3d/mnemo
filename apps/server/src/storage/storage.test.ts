import {
  NotFoundError,
  ValidationError,
  parseObjectFileDocument,
  type ChangeEvent,
} from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBody, tempDir, testClock, testContext } from "../test-utils.js";
import { openDb, SCHEMA_VERSION } from "./db.js";
import { PathTraversalError, isInside, safeJoin, writeFileAtomic } from "./fs-utils.js";
import { toFtsQuery } from "./store.js";

describe("safeJoin", () => {
  const root = path.resolve("/data/root");
  it("joins inside the root", () => {
    expect(safeJoin(root, "ws", "objects", "a.json")).toBe(
      path.join(root, "ws", "objects", "a.json"),
    );
  });
  it.each([["..", "etc"], ["ws/../../x"], ["/etc/passwd"], ["a\0b"], ["..\\..\\win"]])(
    "rejects %s",
    (...segs) => {
      expect(() => safeJoin(root, ...segs)).toThrow(PathTraversalError);
    },
  );
  it("isInside", () => {
    expect(isInside(root, path.join(root, "a"))).toBe(true);
    expect(isInside(root, path.resolve(root, "..", "rootx"))).toBe(false);
  });
});

describe("writeFileAtomic", () => {
  it("writes, overwrites and leaves no temp files", () => {
    const dir = tempDir();
    const file = path.join(dir, "nested", "a.json");
    writeFileAtomic(file, "one");
    writeFileAtomic(file, "two");
    expect(fs.readFileSync(file, "utf8")).toBe("two");
    expect(fs.readdirSync(path.dirname(file))).toEqual(["a.json"]);
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("openDb", () => {
  it("uses WAL and migrates to the latest version", () => {
    const dir = tempDir();
    const db = openDb(path.join(dir, "mnemo.db"));
    expect(db.pragma("journal_mode", { simple: true })).toBe("wal");
    expect(db.pragma("user_version", { simple: true })).toBe(SCHEMA_VERSION);
    db.close();
    // Re-opening is a no-op.
    openDb(path.join(dir, "mnemo.db")).close();
    fs.rmSync(dir, { recursive: true, force: true });
  });
});

describe("toFtsQuery", () => {
  it("quotes tokens and drops FTS syntax", () => {
    expect(toFtsQuery('mito* OR "x" NEAR(')).toBe('"mito"* "OR"* "x"* "NEAR"*');
    expect(toFtsQuery("  ")).toBe("");
    expect(toFtsQuery("Löffel")).toBe('"Löffel"*');
  });
});

describe("Store", () => {
  let ctx: Awaited<ReturnType<typeof testContext>>;
  let events: ChangeEvent[];
  const clock = testClock();

  beforeEach(async () => {
    ctx = await testContext({ now: clock.now });
    events = [];
    ctx.bus.on((e) => {
      if (!e.kind.startsWith("chat.")) events.push(e as ChangeEvent);
    });
  });
  afterEach(() => ctx.cleanup());

  it("creates subjects with versioned metadata and a chosen group", () => {
    const ws = ctx.store.createWorkspace({ name: "Biologie für Anfänger" });
    expect(ws.slug).toBe("biologie-fur-anfanger");
    const file = path.join(ctx.store.workspaceDir(ws.id), "subject.json");
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toEqual({
      id: ws.id,
      name: "Biologie für Anfänger",
      color: "zinc",
      createdAt: clock.now().toISOString(),
      schemaVersion: 2,
      groupId: ctx.store.getSubject(ws.id).groupId,
      icon: "book-open",
    });
    expect(ctx.store.createWorkspace({ name: "Biologie für Anfänger" }).slug).toBe(
      "biologie-fur-anfanger-2",
    );
    expect(events[0]).toEqual({ kind: "workspace.created", workspaceId: ws.id, origin: "api" });
  });

  it("round-trips objects through files", async () => {
    const ws = ctx.store.createWorkspace({ name: "Bio" });
    const created = ["deck", "vocab", "mindmap", "sheet", "quiz", "animation"].map((t) =>
      ctx.store.createObject(ws.id, createBody(t as "deck")),
    );
    for (const obj of created) {
      const file = path.join(ctx.store.workspaceDir(ws.id), "objects", `${obj.id}.json`);
      const text = fs.readFileSync(file, "utf8");
      expect(text.startsWith(`{\n  "id": "${obj.id}",\n  "type": "${obj.type}"`)).toBe(true);
      expect(parseObjectFileDocument(JSON.parse(text))).toMatchObject({
        data: obj,
        fromVersion: 1,
      });
    }
    // A fresh process sees the same data.
    const again = await testContext({ dataRoot: ctx.dataRoot, now: clock.now });
    try {
      expect(again.store.objects(ws.id)).toEqual(ctx.store.objects(ws.id));
      expect(again.loadReport).toMatchObject({ workspaces: 1, objects: 6, invalid: [] });
    } finally {
      await again.close();
    }
  });

  it("generates ids, keeps createdAt on replace and bumps updatedAt", () => {
    const ws = ctx.store.createWorkspace({ name: "Bio" });
    const deck = ctx.store.createObject(ws.id, {
      type: "deck",
      title: "D",
      cards: [{ front: "Q", back: "A" }],
    });
    expect(deck.id).toMatch(/^[A-Za-z0-9]{10}$/);
    if (deck.type !== "deck") throw new Error("type");
    expect(deck.cards[0]?.id).toMatch(/^[A-Za-z0-9]{10}$/);
    clock.advance(60_000);
    const replaced = ctx.store.replaceObject(ws.id, deck.id, {
      type: "deck",
      title: "D2",
      cards: [],
    });
    expect(replaced.createdAt).toBe(deck.createdAt);
    expect(replaced.updatedAt).not.toBe(deck.updatedAt);
    expect(() =>
      ctx.store.replaceObject(ws.id, deck.id, { type: "quiz", title: "Q", questions: [] }),
    ).toThrow(/can't change deck to quiz/);
  });

  it("deletes objects and moves deleted workspaces to the trash", () => {
    const ws = ctx.store.createWorkspace({ name: "Bio" });
    const obj = ctx.store.createObject(ws.id, createBody("sheet"));
    ctx.store.deleteObject(ws.id, obj.id);
    expect(() => ctx.store.getObject(ws.id, obj.id)).toThrow(NotFoundError);
    const folder = ctx.store.workspaceDir(ws.id);
    ctx.store.deleteWorkspace(ws.id);
    expect(fs.existsSync(folder)).toBe(false);
    expect(fs.readdirSync(path.join(ctx.dataRoot, ".trash"))[0]).toMatch(/^bio-/);
    expect(ctx.store.listWorkspaces()).toEqual([]);
  });

  it("guards against traversal through ids", () => {
    const ws = ctx.store.createWorkspace({ name: "Bio" });
    expect(() => ctx.store.getObject(ws.id, "../../mnemo")).toThrow(NotFoundError);
    expect(() => ctx.store.getWorkspace("..")).toThrow(NotFoundError);
    expect(() => ctx.store.createObject(ws.id, { ...createBody("sheet"), id: "../x" })).toThrow(
      ValidationError,
    );
  });

  it("searches titles and content with snippets", () => {
    const ws = ctx.store.createWorkspace({ name: "Bio" });
    const deck = ctx.store.createObject(ws.id, createBody("deck"));
    ctx.store.createObject(ws.id, createBody("vocab"));
    const hits = ctx.store.search("mitochon");
    expect(hits).toHaveLength(1);
    expect(hits[0]).toMatchObject({ objectId: deck.id, type: "deck", workspaceId: ws.id });
    expect(hits[0]?.snippet).toContain("**");
    expect(ctx.store.search("loffel")[0]?.type).toBe("vocab");
    expect(ctx.store.search('"()* :')).toEqual([]);
    ctx.store.deleteObject(ws.id, deck.id);
    expect(ctx.store.search("mitochon")).toEqual([]);
  });

  it("rebuilds the index from files, skipping invalid ones", async () => {
    const ws = ctx.store.createWorkspace({ name: "Bio" });
    ctx.store.createObject(ws.id, createBody("deck"));
    const objectsDir = path.join(ctx.store.workspaceDir(ws.id), "objects");
    fs.writeFileSync(path.join(objectsDir, "broken.json"), "{ nope");
    fs.writeFileSync(
      path.join(objectsDir, "wrongname.json"),
      JSON.stringify({
        ...createBody("sheet"),
        id: "other",
        createdAt: "2026-11-01T00:00:00Z",
        updatedAt: "2026-11-01T00:00:00Z",
      }),
    );
    ctx.db.exec("DELETE FROM objects; DELETE FROM objects_fts;");
    expect(ctx.store.search("mitochon")).toEqual([]);
    const report = ctx.store.load();
    expect(report.objects).toBe(1);
    expect(report.invalid.map((i) => path.basename(i.file)).sort()).toEqual([
      "broken.json",
      "wrongname.json",
    ]);
    expect(ctx.store.search("mitochon")).toHaveLength(1);
  });
});
