import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import { expect, it } from "vitest";
import { readBackupSettings, writeBackupSettings } from "../backup-settings.js";
import { tempDir } from "../test-utils.js";

const cli = fileURLToPath(new URL("../../../../bin/mnemo.mjs", import.meta.url));
const run = promisify(execFile);

it("uses backup settings for CLI snapshot discovery and restores into a fresh folder", async () => {
  const root = tempDir();
  try {
    const data = path.join(root, "data");
    const backups = path.join(root, "snapshots");
    const restore = path.join(root, "restored");
    const content = path.join(data, "structure.json");
    fs.mkdirSync(data);
    fs.writeFileSync(content, '{"groups":[]}');
    expect(readBackupSettings(data)).toEqual({
      directory: path.join(data, "backups"),
      daily: 7,
      weekly: 4,
    });
    expect(() => writeBackupSettings(data, { directory: "." })).toThrow("absolute path");
    expect(() => writeBackupSettings(data, { directory: root })).toThrow("must not contain");
    expect(writeBackupSettings(data, { directory: backups, daily: 2 })).toEqual({
      directory: backups,
      daily: 2,
      weekly: 4,
    });
    const call = (args: string[]) =>
      run(process.execPath, [cli, ...args, "--data-dir", data, "--json"], { windowsHide: true });
    const created = await call(["backup"]);
    const snapshot = JSON.parse(created.stdout) as { id: string; reason: string };
    expect(snapshot.reason).toBe("manual");
    const listed = await call(["backup", "--list"]);
    expect(JSON.parse(listed.stdout)).toEqual([snapshot]);
    const update = await call(["backup", "--before-update"]);
    expect(JSON.parse(update.stdout)).toMatchObject({ reason: "before-update" });
    fs.writeFileSync(content, '{"groups":["changed"]}');

    const restored = await call(["restore", snapshot.id, "--to", restore]);
    expect(JSON.parse(restored.stdout)).toEqual({ id: snapshot.id, destination: restore });
    expect(fs.readFileSync(path.join(restore, "structure.json"), "utf8")).toBe('{"groups":[]}');
    expect(fs.readFileSync(content, "utf8")).toBe('{"groups":["changed"]}');
    await expect(call(["restore", snapshot.id, "--to", restore])).rejects.toMatchObject({
      code: 1,
    });
    expect(writeBackupSettings(data, { directory: null, weekly: 0 })).toEqual({
      directory: path.join(data, "backups"),
      daily: 2,
      weekly: 0,
    });
  } finally {
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
}, 15_000);
