import Database from "better-sqlite3";
import fs from "node:fs";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { BackupStore } from "./backup.js";
import { openDb } from "./storage/db.js";
import { tempDir, testClock } from "./test-utils.js";

const roots: string[] = [];

function setup() {
  const parent = tempDir();
  roots.push(parent);
  const dataRoot = path.join(parent, "live");
  fs.mkdirSync(dataRoot);
  return { parent, dataRoot };
}

afterEach(() => {
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
});

describe("local backup storage", () => {
  it("snapshots files and a live SQLite database, then restores to a fresh folder", async () => {
    const { parent, dataRoot } = setup();
    const filename = path.join("workspaces", "history", "objects", "one.json");
    fs.mkdirSync(path.dirname(path.join(dataRoot, filename)), { recursive: true });
    fs.writeFileSync(path.join(dataRoot, filename), '{"title":"Original"}\n');
    fs.writeFileSync(path.join(dataRoot, "api.json"), '{"token":"ephemeral"}');
    const db = openDb(path.join(dataRoot, "mnemo.db"));
    try {
      db.exec("CREATE TABLE backup_probe (value TEXT)");
      db.prepare("INSERT INTO backup_probe VALUES (?)").run("before backup");
      const backup = new BackupStore({ dataRoot, db });
      const snapshot = await backup.create();
      expect(await backup.list()).toEqual([snapshot]);
      db.prepare("INSERT INTO backup_probe VALUES (?)").run("after backup");
      fs.writeFileSync(path.join(dataRoot, filename), '{"title":"Edited"}');

      const target = path.join(parent, "restored");
      expect(await backup.restore(snapshot.id, target)).toBe(target);
      expect(fs.readFileSync(path.join(target, filename), "utf8")).toBe('{"title":"Original"}\n');
      expect(fs.existsSync(path.join(target, "api.json"))).toBe(false);
      expect(fs.existsSync(path.join(target, "backups"))).toBe(false);
      const restored = new Database(path.join(target, "mnemo.db"), { readonly: true });
      try {
        expect(restored.prepare("SELECT value FROM backup_probe").pluck().all()).toEqual([
          "before backup",
        ]);
        expect(db.prepare("SELECT value FROM backup_probe").pluck().all()).toHaveLength(2);
      } finally {
        restored.close();
      }
      await expect(backup.restore(snapshot.id, target)).rejects.toThrow("already exists");
      await expect(backup.restore("../other", path.join(parent, "bad"))).rejects.toThrow(
        "Invalid backup ID",
      );
    } finally {
      db.close();
    }
  });

  it("backs up the database without applying migrations and cleans up a failed restore", async () => {
    const { parent, dataRoot } = setup();
    const source = new Database(path.join(dataRoot, "mnemo.db"));
    source.pragma("user_version = 1");
    source.close();
    const directory = path.join(parent, "snapshots");
    const backup = new BackupStore({ dataRoot, directory });
    const snapshot = await backup.create("before-migration");
    const filename = path.join(directory, snapshot.id, "data", "mnemo.db");
    const snapshotDb = new Database(filename, { readonly: true });
    try {
      expect(snapshotDb.pragma("user_version", { simple: true })).toBe(1);
    } finally {
      snapshotDb.close();
    }
    fs.writeFileSync(filename, "broken DB");
    const target = path.join(parent, "broken-restore");
    await expect(backup.restore(snapshot.id, target)).rejects.toThrow();
    expect(fs.existsSync(target)).toBe(false);
  });

  it("keeps configured daily and weekly snapshots, preserving manual ones", async () => {
    const { parent, dataRoot } = setup();
    const clock = testClock("2026-11-02T09:00:00.000Z");
    const backup = new BackupStore({ dataRoot, now: clock.now, daily: 2, weekly: 2 });
    const auto = async (date: string) => {
      clock.set(date);
      const snapshot = await backup.createIfDue();
      if (!snapshot) throw new Error("Expected a daily snapshot");
      return snapshot;
    };
    const first = await auto("2026-11-02T09:00:00.000Z");
    const manual = await backup.create();
    const olderWeek = await auto("2026-11-09T09:00:00.000Z");
    const yesterday = await auto("2026-11-16T09:00:00.000Z");
    clock.set("2026-11-17T09:00:00.000Z");
    const [today, duplicate] = await Promise.all([backup.createIfDue(), backup.createIfDue()]);
    expect(duplicate).toBeNull();
    expect(await backup.list()).toEqual([today, yesterday, olderWeek, manual]);
    expect(fs.existsSync(path.join(backup.directory, first.id))).toBe(false);

    const target = path.join(parent, "restored-without-db");
    await backup.restore(manual.id, target);
    expect(fs.readdirSync(target)).toEqual([]);
  });

  it("does not follow links from live data or a modified snapshot", async () => {
    const { parent, dataRoot } = setup();
    const outside = path.join(parent, "outside");
    fs.mkdirSync(outside);
    fs.writeFileSync(path.join(outside, "private.txt"), "outside the data folder");
    fs.symlinkSync(outside, path.join(dataRoot, "linked"), "junction");
    const backup = new BackupStore({ dataRoot });
    const snapshot = await backup.create();
    const payload = path.join(backup.directory, snapshot.id, "data");
    expect(fs.existsSync(path.join(payload, "linked"))).toBe(false);
    fs.symlinkSync(outside, path.join(payload, "linked"), "junction");
    const target = path.join(parent, "restored");
    await expect(backup.restore(snapshot.id, target)).rejects.toThrow("unsupported file or link");
    expect(fs.existsSync(target)).toBe(false);
  });
});
