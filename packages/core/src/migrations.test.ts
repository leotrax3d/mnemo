import { describe, expect, it } from "vitest";
import { fixture } from "./fixtures/index.js";
import { OBJECT_TYPES } from "./object-types.js";
import {
  migrateFileDocument,
  OBJECT_FILE_MIGRATIONS,
  SUBJECT_FILE_MIGRATIONS,
} from "./migrations.js";

describe("file version migrations", () => {
  it("upgrades each legacy core object without losing fields", () => {
    for (const type of OBJECT_TYPES) {
      const original = { ...fixture(type), futureMetadata: { nested: [1, { value: 2 }] } };
      const result = migrateFileDocument(original, OBJECT_FILE_MIGRATIONS);
      expect(result).toEqual({
        document: { ...original, schemaVersion: 1 },
        fromVersion: 0,
        schemaVersion: 1,
      });
      expect(migrateFileDocument(result.document, OBJECT_FILE_MIGRATIONS).document).toBe(
        result.document,
      );
    }
  });

  it("adds version metadata to an old subject without changing its ID", () => {
    const original = {
      id: "7Nd8vp0kAx",
      name: "Biology",
      color: "teal",
      createdAt: "2026-11-28T08:00:00Z",
    };
    expect(migrateFileDocument(original, SUBJECT_FILE_MIGRATIONS).document).toEqual({
      ...original,
      schemaVersion: 1,
    });
  });

  it("runs a chain in order while preserving original and untouched fields", () => {
    const source = { key: "seed", extension: ["keep"], schemaVersion: 0 };
    const result = migrateFileDocument(source, [
      ({ key }) => ({ renamed: { value: key } }),
      ({ renamed }) => ({ wrapped: [renamed] }),
    ]);
    expect(result.document).toEqual({
      key: "seed",
      extension: ["keep"],
      renamed: { value: "seed" },
      wrapped: [{ value: "seed" }],
      schemaVersion: 2,
    });
    expect(source).toEqual({ key: "seed", extension: ["keep"], schemaVersion: 0 });
  });

  it.each([undefined, null, -1, 1.5, "1", 99])(
    "rejects unsupported version %s",
    (schemaVersion) => {
      expect(() => migrateFileDocument({ schemaVersion }, OBJECT_FILE_MIGRATIONS)).toThrow(
        /schemaVersion/,
      );
    },
  );
});
