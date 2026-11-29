import { ConflictError, toStableJson } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createContext, type AppContext } from "../context.js";
import { tempDir, testClock } from "../test-utils.js";
import { applyOperationPatch, OperationLog, type OperationDocument } from "./operation-log.js";

describe("Store operation log", () => {
  let root: string;
  let ctx: AppContext;
  let ws: string;
  let subjectDir: string;
  let objectFile: string;
  const clock = testClock();
  const id = "test-deck";
  const initial = {
    id,
    type: "deck",
    title: "Species",
    cards: [{ id: "intro-card", front: "What is Mnemo?", back: "A learning tool." }],
  };

  beforeEach(async () => {
    root = tempDir();
    ctx = await createContext({ dataRoot: root, watch: false, now: clock.now });
    ws = ctx.store.createWorkspace({ name: "Study" }).id;
    subjectDir = ctx.store.workspaceDir(ws);
    objectFile = path.join(subjectDir, "objects", id + ".json");
  });

  afterEach(async () => {
    vi.restoreAllMocks();
    await ctx.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  const log = () => new OperationLog(subjectDir, ctx.db, { now: clock.now });
  const fromDisk = () =>
    JSON.parse(fs.readFileSync(objectFile, "utf8")) as Exclude<OperationDocument, null>;

  it("journals creation, replacement, item edits and deletion and preserves unknown extensions", () => {
    const events: string[] = [];
    ctx.bus.on((event) => events.push(event.kind));
    ctx.store.createObject(ws, initial);
    const created = fromDisk();
    const extended = { ...created, extension: { knownByNewerClient: true } };
    fs.writeFileSync(objectFile, toStableJson(extended));

    clock.advance(1000);
    ctx.store.patchObject(ws, id, { title: "Botany" });
    const renamed = fromDisk();
    expect(renamed.extension).toEqual(extended.extension);
    clock.advance(1000);
    ctx.store.replaceObject(ws, id, { ...initial, title: "Biology" });
    clock.advance(1000);
    ctx.store.addItems(ws, id, [{ id: "second", front: "Why?", back: "For testing." }]);
    clock.advance(1000);
    ctx.store.updateItems(ws, id, [{ id: "second", back: "New text." }]);
    clock.advance(1000);
    ctx.store.removeItems(ws, id, ["second"]);
    const last = fromDisk();
    ctx.store.deleteObject(ws, id);

    const history = log().history(id);
    expect(history).toHaveLength(7);
    expect(history.every(({ objectId, author }) => objectId === id && author === "user")).toBe(
      true,
    );
    const [create, patch] = history;
    const deleted = history.at(-1);
    if (!create || !patch || !deleted) throw new Error("missing operation");
    expect(applyOperationPatch(null, create.patch)).toEqual(created);
    expect(applyOperationPatch(renamed, patch.patch, "backward")).toEqual(extended);
    expect(applyOperationPatch(null, deleted.patch, "backward")).toEqual(last);
    expect(fs.existsSync(objectFile)).toBe(false);
    expect(events).toEqual([
      "object.created",
      ...Array.from({ length: 5 }, () => "object.updated"),
      "object.deleted",
    ]);
  });

  it("rejects replacing or deleting an unnoticed external revision", () => {
    ctx.store.createObject(ws, initial);
    fs.writeFileSync(objectFile, toStableJson({ ...fromDisk(), title: "External edit" }));
    expect(() => ctx.store.patchObject(ws, id, { title: "Overwrite" })).toThrow(ConflictError);
    expect(() => ctx.store.deleteObject(ws, id)).toThrow(ConflictError);
    expect(fromDisk().title).toBe("External edit");
    expect(log().history(id)).toHaveLength(1);
  });

  function interruptAppend(action: () => void) {
    const open = fs.openSync;
    const historyPath = path.join(subjectDir, "ops", id + ".jsonl");
    const fault = vi.spyOn(fs, "openSync").mockImplementation((file, flags, mode) => {
      if (file === historyPath && flags === "a")
        throw new Error("simulated interrupted history append");
      return open(file, flags, mode);
    });
    try {
      expect(action).toThrow(/interrupted history append/);
    } finally {
      fault.mockRestore();
    }
  }

  it("recovers an object changed just before the log append and indexes it on restart", async () => {
    ctx.store.createObject(ws, initial);
    clock.advance(1000);
    interruptAppend(() => {
      ctx.store.patchObject(ws, id, { title: "Recovered botany" });
    });
    expect(ctx.store.getObject(ws, id).title).toBe("Species");
    expect(fromDisk().title).toBe("Recovered botany");
    await ctx.close();

    ctx = await createContext({ dataRoot: root, watch: false, now: clock.now });
    expect(log().history(id)).toHaveLength(2);
    expect(ctx.store.getObject(ws, id).title).toBe("Recovered botany");
    expect(ctx.store.search("botany")).toMatchObject([{ objectId: id }]);
    expect(ctx.loadReport.invalid).toEqual([]);
  });

  it("retains a conflicting pending operation and refuses to migrate its external revision", async () => {
    ctx.store.createObject(ws, initial);
    clock.advance(1000);
    interruptAppend(() => {
      ctx.store.patchObject(ws, id, { title: "Pending change" });
    });
    const external = toStableJson({ ...fromDisk(), schemaVersion: 0, title: "External conflict" });
    fs.writeFileSync(objectFile, external);
    await ctx.close();

    ctx = await createContext({ dataRoot: root, watch: false, now: clock.now });
    expect(fs.readFileSync(objectFile, "utf8")).toBe(external);
    expect(ctx.loadReport.invalid).toEqual([
      { file: objectFile, error: expect.stringMatching(/changed during operation recovery/) },
    ]);
    expect(ctx.store.getObject(ws, id).title).toBe("External conflict");
    expect(() => ctx.store.deleteObject(ws, id)).toThrow(ConflictError);
  });
});
