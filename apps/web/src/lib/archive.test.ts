import { describe, expect, it } from "vitest";
import {
  archiveImportEnvelope,
  canReplaceArchiveRow,
  normalizePluginPreview,
  objectArchivePath,
  pluginObjectArchivePath,
  type ArchivePreview,
} from "./archive";

const preview: ArchivePreview = {
  archiveDigest: "a".repeat(64),
  canApply: true,
  manifest: { title: "Practice", sourceMaterialIncluded: false, citations: [], omittedAssets: [] },
  objects: [
    { id: "new", type: "deck", title: "New", status: "new", revision: null },
    {
      id: "edit",
      type: "deck",
      title: "Edit",
      status: "conflict",
      revision: "b".repeat(64),
      existing: { id: "edit", type: "deck", title: "Old" },
    },
  ],
};

describe("archive client", () => {
  it("frames the preview digest and each exact revision with the unchanged ZIP bytes", async () => {
    const payload = new Uint8Array([80, 75, 0, 32, 255]);
    const envelope = archiveImportEnvelope(
      new Blob([payload]),
      preview,
      new Map([["edit", "duplicate"]]),
    );
    expect(envelope.type).toBe("application/vnd.mnemo-import");
    const buffer = await envelope.arrayBuffer();
    const headerLength = new DataView(buffer).getUint32(0);
    const header = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + headerLength)));
    expect(header).toEqual({
      archiveDigest: preview.archiveDigest,
      choices: [
        { id: "new", revision: null },
        { id: "edit", revision: "b".repeat(64), action: "duplicate" },
      ],
    });
    expect(new Uint8Array(buffer.slice(4 + headerLength))).toEqual(payload);
  });

  it("adds a choice for every plugin record in a mixed archive", async () => {
    const mixed: ArchivePreview = {
      ...preview,
      pluginObjects: [
        {
          id: "7d52d352-fda3-4143-9d73-d7fa4c49ee04",
          type: "timeline",
          version: "1.0.0",
          title: "Rome",
          status: "conflict",
          revision: "c".repeat(64),
          plugin: true,
        },
      ],
    };
    const actions = new Map([
      ["edit", "skip" as const],
      ["7d52d352-fda3-4143-9d73-d7fa4c49ee04", "duplicate" as const],
    ]);
    const buffer = await archiveImportEnvelope(new Blob(), mixed, actions, true).arrayBuffer();
    const headerLength = new DataView(buffer).getUint32(0);
    const header = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + headerLength)));
    expect(header.choices).toEqual([
      { id: "new", revision: null },
      { id: "edit", revision: "b".repeat(64), action: "skip" },
      {
        id: "7d52d352-fda3-4143-9d73-d7fa4c49ee04",
        revision: "c".repeat(64),
        action: "duplicate",
      },
    ]);
  });

  it("includes source consent only after the user opts in", async () => {
    const buffer = await archiveImportEnvelope(new Blob(), preview, new Map(), true).arrayBuffer();
    const headerLength = new DataView(buffer).getUint32(0);
    const header = JSON.parse(new TextDecoder().decode(buffer.slice(4, 4 + headerLength)));
    expect(header).toMatchObject({ includeSourceMaterial: true });
  });

  it("offers replace only when the incoming and existing IDs and types match", () => {
    const row = preview.objects[1];
    if (!row?.existing) throw new Error("fixture missing");
    expect(canReplaceArchiveRow(row)).toBe(true);
    expect(canReplaceArchiveRow({ ...row, existing: { ...row.existing, type: "sheet" } })).toBe(
      false,
    );
    expect(canReplaceArchiveRow({ ...row, existing: { ...row.existing, id: "EDIT" } })).toBe(false);
  });

  it("preserves the subject and object IDs in old and new export links", () => {
    for (const collection of ["workspaces", "subjects"]) {
      expect(objectArchivePath(`/api/${collection}/s1/objects/d1/export`)).toBe(
        "/subjects/s1/objects/d1/archive.mnemo",
      );
    }
    expect(
      objectArchivePath("https://elsewhere.test/api/workspaces/s1/objects/d1/export"),
    ).toBeUndefined();
  });
});

describe("plugin archives", () => {
  it("builds an encoded plugin object archive path", () => {
    expect(pluginObjectArchivePath("s1", "time line", "0b1c")).toBe(
      "/subjects/s1/plugins/time%20line/objects/0b1c/archive.mnemo",
    );
  });

  it("normalizes a plugin preview and keeps consent in the import header", async () => {
    const normalized = normalizePluginPreview({
      archiveDigest: "c".repeat(64),
      objects: [
        {
          id: "p1",
          title: "Dates",
          type: "timeline",
          version: "1.0.0",
          status: "conflict",
          revision: "d".repeat(64),
          existing: { id: "p1", title: "Old dates", type: "timeline" },
        },
      ],
    });
    expect(normalized.manifest.title).toBe("Dates");
    expect(normalized.objects[0]).not.toHaveProperty("version");
    const envelope = archiveImportEnvelope(
      new Blob(["zip"]),
      normalized,
      new Map([["p1", "duplicate"]]),
      true,
    );
    const bytes = new Uint8Array(await envelope.arrayBuffer());
    const length = new DataView(bytes.buffer).getUint32(0, false);
    const header = JSON.parse(new TextDecoder().decode(bytes.slice(4, 4 + length))) as unknown;
    expect(header).toEqual({
      archiveDigest: "c".repeat(64),
      choices: [{ id: "p1", revision: "d".repeat(64), action: "duplicate" }],
      includeSourceMaterial: true,
    });
  });
});
