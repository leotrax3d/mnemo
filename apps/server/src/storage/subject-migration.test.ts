import { emptySubjectStructure, toStableJson } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { BackupStore } from "../backup.js";
import { tempDir } from "../test-utils.js";
import { migrateLegacySubjects } from "./subject-migration.js";

const createdAt = "2026-11-01T00:00:00.000Z";
const firstId = "a-subject";
const secondId = "b-subject";

describe("offline subject migration", () => {
  let root: string;
  let backups: BackupStore;

  function legacy(slug: string, id: string, extras = {}) {
    const directory = path.join(root, "workspaces", slug);
    fs.mkdirSync(path.join(directory, "objects"), { recursive: true });
    fs.mkdirSync(path.join(directory, "chats"), { recursive: true });
    fs.writeFileSync(path.join(directory, "objects", "obj.json"), "object bytes");
    fs.writeFileSync(path.join(directory, "chats", "chat.jsonl"), "transcript bytes");
    const metadata = path.join(directory, "workspace.json");
    fs.writeFileSync(metadata, toStableJson({ id, name: slug, createdAt, ...extras }));
    return { directory, metadata };
  }

  beforeEach(() => {
    root = tempDir();
    backups = new BackupStore({ dataRoot: root });
  });
  afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
  });

  it("leaves new installs empty and does not seed a default group", async () => {
    expect(await migrateLegacySubjects(root, backups)).toBeNull();
    expect(fs.readdirSync(root)).toEqual([]);
  });

  it("backs up and moves all subject content while keeping IDs and unknown metadata", async () => {
    const { metadata } = legacy("biology", firstId, {
      icon: "flask-conical",
      groupId: "legacy-group-value",
      extension: { color: "other" },
    });
    const old = fs.readFileSync(metadata, "utf8");
    legacy("chemistry", secondId);
    const result = await migrateLegacySubjects(root, backups);
    expect(result?.groups).toMatchObject([
      {
        name: "Imported subjects",
        children: [
          { id: firstId, kind: "subject" },
          { id: secondId, kind: "subject" },
        ],
      },
    ]);
    const biology = path.join(root, "subjects", "biology");
    expect(JSON.parse(fs.readFileSync(path.join(biology, "subject.json"), "utf8"))).toMatchObject({
      id: firstId,
      groupId: result?.groups[0]?.id,
      schemaVersion: 2,
      icon: "flask-conical",
      extension: { color: "other" },
      legacyFields: { groupId: "legacy-group-value" },
    });
    expect(fs.readFileSync(path.join(biology, "objects", "obj.json"), "utf8")).toBe("object bytes");
    expect(fs.readFileSync(path.join(biology, "chats", "chat.jsonl"), "utf8")).toBe(
      "transcript bytes",
    );
    expect(fs.existsSync(path.join(biology, "workspace.json"))).toBe(false);
    expect(fs.existsSync(metadata)).toBe(false);
    expect(JSON.parse(fs.readFileSync(path.join(root, "structure.json"), "utf8"))).toEqual(result);
    const snapshots = await backups.list();
    expect(snapshots).toHaveLength(1);
    const [snapshot] = snapshots;
    if (!snapshot) throw new Error("backup missing");
    expect(snapshot.reason).toBe("before-migration");
    expect(
      fs.readFileSync(
        path.join(
          backups.directory,
          snapshot.id,
          "data",
          "workspaces",
          "biology",
          "workspace.json",
        ),
        "utf8",
      ),
    ).toBe(old);
    expect(await migrateLegacySubjects(root, backups)).toBeNull();
    expect(await backups.list()).toEqual(snapshots);
  });

  it("resumes from an interruption after moving a directory and before its metadata write", async () => {
    legacy("biology", firstId);
    legacy("chemistry", secondId);
    const rename = fs.renameSync;
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((source, destination) => {
      if (String(destination) === path.join(root, "subjects", "biology", "subject.json"))
        throw new Error("simulate power loss before metadata write");
      rename(source, destination);
    });
    await expect(migrateLegacySubjects(root, backups)).rejects.toThrow(/simulate power loss/);
    spy.mockRestore();
    expect(fs.existsSync(path.join(root, "subjects", "biology", "workspace.json"))).toBe(true);
    expect(fs.existsSync(path.join(root, "workspaces", "chemistry", "objects", "obj.json"))).toBe(
      true,
    );
    expect(fs.existsSync(path.join(root, "structure.json"))).toBe(false);
    expect(await backups.list()).toHaveLength(1);

    expect((await migrateLegacySubjects(root, backups))?.groups[0]?.children).toMatchObject([
      { id: firstId },
      { id: secondId },
    ]);
    expect(fs.existsSync(path.join(root, ".workspace-to-subject.json"))).toBe(false);
    expect(fs.existsSync(path.join(root, "subjects", "chemistry", "subject.json"))).toBe(true);
    expect(await backups.list()).toHaveLength(1);
  });

  it("preserves existing structure and treats backup failure as a no-op", async () => {
    const { metadata } = legacy("physics", firstId);
    const structure = {
      ...emptySubjectStructure(),
      groups: [{ kind: "group", id: "existing", name: "Subject group", children: [] }],
    };
    const file = path.join(root, "structure.json");
    fs.writeFileSync(file, toStableJson(structure));
    const create = vi.fn<typeof backups.create>().mockRejectedValue(new Error("snapshot failed"));
    await expect(migrateLegacySubjects(root, { create })).rejects.toThrow("snapshot failed");
    expect(fs.existsSync(metadata)).toBe(true);
    expect(fs.readFileSync(file, "utf8")).toBe(toStableJson(structure));
    expect(fs.existsSync(path.join(root, "subjects"))).toBe(false);

    const migrated = await migrateLegacySubjects(root, backups);
    expect(migrated?.groups).toMatchObject([structure.groups[0], { name: "Imported subjects" }]);
  });

  it("rejects duplicate IDs and existing destination data before writing or backing up", async () => {
    const first = legacy("biology", firstId);
    const second = legacy("chemistry", firstId);
    await expect(migrateLegacySubjects(root, backups)).rejects.toThrow(/Duplicate subject ID/);
    expect(fs.existsSync(first.metadata)).toBe(true);
    expect(fs.existsSync(second.metadata)).toBe(true);
    expect(await backups.list()).toHaveLength(0);

    fs.mkdirSync(path.join(root, "subjects", "biology"), { recursive: true });
    await expect(migrateLegacySubjects(root, backups)).rejects.toThrow(/already contains data/);
    expect(fs.existsSync(first.metadata)).toBe(true);
    expect(await backups.list()).toHaveLength(0);
  });
});
