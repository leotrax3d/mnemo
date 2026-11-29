import { parseObjectFileDocument, toStableJson } from "@mnemo/core";
import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createContext, type AppContext } from "../context.js";
import { tempDir, waitFor } from "../test-utils.js";
import { SCHEMA_VERSION, openDb, readDatabaseVersion } from "./db.js";
import { applyFileMigrations, planFileMigrations } from "./file-migrations.js";

const id = "abcdefgh01";
const workspaceId = "abcdefgh02";
const cardOne = { id: "abcdefgh03", front: "Question one", back: "Answer one" };
const cardTwo = { id: "abcdefgh04", front: "Question two", back: "Answer two" };
const now = "2026-11-01T00:00:00.000Z";
const deck = {
  id,
  type: "deck",
  title: "Old notes",
  createdAt: now,
  updatedAt: now,
  custom: { theme: "future" },
  cards: [{ ...cardOne, annotation: { source: "future" } }, cardTwo],
};
const workspace = {
  id: workspaceId,
  name: "Old subject",
  color: "sky",
  createdAt: now,
  custom: ["future group"],
};

describe("versioned learning files", () => {
  let root: string;
  let workspaces: string;
  let metadata: string;
  let object: string;
  let ctx: AppContext | undefined;

  beforeEach(() => {
    root = tempDir();
    workspaces = path.join(root, "workspaces");
    const subject = path.join(workspaces, "old");
    metadata = path.join(subject, "workspace.json");
    object = path.join(subject, "objects", `${id}.json`);
    fs.mkdirSync(path.dirname(object), { recursive: true });
  });
  afterEach(async () => {
    await ctx?.close();
    ctx = undefined;
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  it("snapshots originals before upgrading files and the SQLite user_version", async () => {
    fs.writeFileSync(metadata, toStableJson(workspace));
    fs.writeFileSync(object, toStableJson(deck));
    const filename = path.join(root, "mnemo.db");
    const old = openDb(filename);
    const previousVersion = SCHEMA_VERSION - 1;
    old.exec(`
      DROP TABLE plugin_permissions; DROP TABLE plugin_objects; DROP TABLE plugin_reviews;
      PRAGMA user_version = ${previousVersion};
      CREATE TABLE migration_sentinel (value TEXT);
      INSERT INTO migration_sentinel (value) VALUES ('persist me');
    `);
    old.close();
    expect(() => openDb(filename)).toThrow(/Back up mnemo.db/);
    expect(readDatabaseVersion(filename)).toBe(previousVersion);

    ctx = await createContext({ dataRoot: root, subjectLayout: false, watch: false });
    expect(ctx.loadReport).toEqual({ workspaces: 1, objects: 1, invalid: [] });
    expect(readDatabaseVersion(filename)).toBe(SCHEMA_VERSION);
    expect(ctx.db.prepare("SELECT value FROM migration_sentinel").pluck().get()).toBe("persist me");
    const snapshots = await ctx.backups.list();
    expect(snapshots).toHaveLength(1);
    const [snapshot] = snapshots;
    if (!snapshot) throw new Error("snapshot missing");
    expect(snapshot.reason).toBe("before-migration");
    const original = path.join(ctx.backups.directory, snapshot.id, "data");
    expect(
      fs.readFileSync(path.join(original, "workspaces", "old", "workspace.json"), "utf8"),
    ).toBe(toStableJson(workspace));
    expect(
      fs.readFileSync(path.join(original, "workspaces", "old", "objects", `${id}.json`), "utf8"),
    ).toBe(toStableJson(deck));
    const snapshotDb = new Database(path.join(original, "mnemo.db"), { readonly: true });
    try {
      expect(snapshotDb.pragma("user_version", { simple: true })).toBe(previousVersion);
    } finally {
      snapshotDb.close();
    }
    expect(JSON.parse(fs.readFileSync(object, "utf8"))).toEqual({ ...deck, schemaVersion: 1 });
    expect(JSON.parse(fs.readFileSync(metadata, "utf8"))).toEqual({
      ...workspace,
      schemaVersion: 1,
    });
    expect(ctx.store.getObject(workspaceId, id)).not.toHaveProperty("custom");

    ctx.store.replaceObject(workspaceId, id, {
      type: "deck",
      title: "Reordered",
      cards: [cardTwo, cardOne],
    });
    ctx.store.updateWorkspace(workspaceId, { name: "Renamed" });
    expect(JSON.parse(fs.readFileSync(object, "utf8"))).toMatchObject({
      schemaVersion: 1,
      title: "Reordered",
      custom: deck.custom,
      cards: [cardTwo, { ...cardOne, annotation: { source: "future" } }],
    });
    expect(JSON.parse(fs.readFileSync(metadata, "utf8"))).toMatchObject({
      schemaVersion: 1,
      name: "Renamed",
      custom: workspace.custom,
    });
    await ctx.close();
    ctx = undefined;
    ctx = await createContext({ dataRoot: root, subjectLayout: false, watch: false });
    expect(await ctx.backups.list()).toEqual(snapshots);
  });

  it("makes no migration writes when the backup fails", async () => {
    fs.writeFileSync(metadata, toStableJson(workspace));
    fs.writeFileSync(object, toStableJson(deck));
    // The default backup folder is unavailable because that path is an ordinary file.
    fs.writeFileSync(path.join(root, "backups"), "");
    await expect(
      createContext({ dataRoot: root, subjectLayout: false, watch: false }),
    ).rejects.toThrow();
    expect(fs.readFileSync(object, "utf8")).toBe(toStableJson(deck));
    expect(fs.readFileSync(metadata, "utf8")).toBe(toStableJson(workspace));
    expect(readDatabaseVersion(path.join(root, "mnemo.db"))).toBeNull();
  });

  it("leaves concurrent edits, invalid files and future-version files untouched", () => {
    fs.writeFileSync(metadata, toStableJson(workspace));
    fs.writeFileSync(object, toStableJson(deck));
    const corrupt = path.join(path.dirname(object), "broken.json");
    fs.writeFileSync(corrupt, "not JSON");
    const plan = planFileMigrations(workspaces);
    expect(plan).toHaveLength(2);
    const newer = toStableJson({ ...deck, schemaVersion: 99 });
    fs.writeFileSync(object, newer);
    applyFileMigrations(workspaces, plan);
    expect(fs.readFileSync(object, "utf8")).toBe(newer);
    expect(fs.readFileSync(corrupt, "utf8")).toBe("not JSON");
    expect(() => parseObjectFileDocument(JSON.parse(newer))).toThrow(/newer than supported/);
    expect(planFileMigrations(workspaces)).toHaveLength(0);
  });

  it("backs up a legacy object added by a sync tool before writing its version", async () => {
    fs.writeFileSync(metadata, toStableJson({ ...workspace, schemaVersion: 1 }));
    ctx = await createContext({ dataRoot: root, subjectLayout: false, watch: { stabilityMs: 50 } });
    fs.writeFileSync(object, toStableJson(deck));
    const store = ctx.store;
    await waitFor(() => store.listObjects(workspaceId).some((item) => item.id === id));
    expect(JSON.parse(fs.readFileSync(object, "utf8"))).toMatchObject({ schemaVersion: 1 });
    expect(await ctx.backups.list()).toMatchObject([{ reason: "before-migration" }]);
  });
});
