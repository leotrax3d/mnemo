import { describe, expect, it } from "vitest";
import {
  archiveImportEnvelope,
  canReplaceArchiveRow,
  objectArchivePath,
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
