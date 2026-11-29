import { ConflictError, toStableJson } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { tempDir } from "../test-utils.js";
import { openDb, type Db } from "./db.js";
import {
  applyOperationPatch,
  makeOperationPatch,
  OperationLog,
  type OperationDocument,
  type OperationInput,
} from "./operation-log.js";

const before = {
  id: "learn",
  schemaVersion: 1,
  title: "Before",
  cards: [{ id: "c1", front: "Q" }],
};
const after = {
  ...before,
  title: "Änderung",
  cards: [...before.cards, { id: "c2", front: "New" }],
};
const input: OperationInput = {
  objectId: "learn",
  author: "agent",
  turnId: "turnx",
  operationId: "op1",
  before,
  after,
};
let root: string;
let subject: string;
let db: Db;
let log: OperationLog;
let objectFile: string;
let logFile: string;
let pendingFile: string;

beforeEach(() => {
  root = tempDir();
  subject = path.join(root, "subjects", "test");
  fs.mkdirSync(path.join(subject, "objects"), { recursive: true });
  objectFile = path.join(subject, "objects", "learn.json");
  logFile = path.join(subject, "ops", "learn.jsonl");
  pendingFile = path.join(subject, "ops", ".learn.pending.json");
  db = openDb(path.join(root, "mnemo.db"));
  log = new OperationLog(subject, db);
  fs.writeFileSync(objectFile, toStableJson(before));
});
afterEach(() => {
  db.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

describe("operation patches", () => {
  it("records a small splice and can apply a patch in either direction", () => {
    const patch = makeOperationPatch(before, after);
    if (!patch) throw new Error("expected patch");
    expect(patch.changes).toContainEqual({
      kind: "splice",
      path: ["cards"],
      offset: 1,
      before: [],
      after: [{ id: "c2", front: "New" }],
    });
    expect(applyOperationPatch(before, patch)).toEqual(after);
    expect(applyOperationPatch(after, patch, "backward")).toEqual(before);
    expect(() =>
      applyOperationPatch({ ...after, deletedExternally: true }, patch, "backward"),
    ).toThrow(ConflictError);
    expect(makeOperationPatch(before, { ...before })).toBeNull();
  });

  it("round-trips unknown keys and avoids following prototypes", () => {
    const extended = JSON.parse('{"id":"learn","__proto__":{"extra":true}}') as OperationDocument;
    const patch = makeOperationPatch(before, extended);
    if (!patch) throw new Error("expected patch");
    const changed = applyOperationPatch(before, patch);
    expect(changed).toEqual(extended);
    expect(Object.getPrototypeOf(changed ?? {}).extra).toBeUndefined();
    expect(applyOperationPatch(changed, patch, "backward")).toEqual(before);
  });
});

describe("operation log", () => {
  it("stores attributed operations, preserves extensions, and retries the same operation once", () => {
    const edited = { ...input, after: { ...after, extension: { flags: ["keep"] } } };
    const record = log.commit(edited);
    expect(record).toMatchObject({
      id: "op1",
      author: "agent",
      objectId: "learn",
      turnId: "turnx",
      groupId: "turnx",
    });
    expect(JSON.parse(fs.readFileSync(objectFile, "utf8"))).toEqual(edited.after);
    expect(log.commit(edited)).toEqual(record);
    expect(log.history("learn")).toEqual([record]);
    expect(fs.existsSync(pendingFile)).toBe(false);
    expect(() => log.commit({ ...edited, after })).toThrow(ConflictError);
  });

  it("records deletion and recreation and checks safe IDs", () => {
    const deleted = log.commit({
      objectId: "learn",
      operationId: "erase",
      author: "user",
      before,
      after: null,
    });
    expect(deleted).toMatchObject({ author: "user", groupId: "erase" });
    expect(fs.existsSync(objectFile)).toBe(false);
    expect(
      log.commit({ objectId: "learn", operationId: "erase", author: "user", before, after: null }),
    ).toEqual(deleted);
    expect(
      log.commit({ objectId: "learn", author: "user", before: null, after: before }),
    ).not.toBeNull();
    expect(JSON.parse(fs.readFileSync(objectFile, "utf8"))).toEqual(before);
    expect(() => log.commit({ ...input, operationId: "../escape" })).toThrow(/Invalid operation/);
    expect(() => log.history("../escape")).toThrow(/Invalid operation/);
  });

  it("serializes competing service writers and rejects an unseen external edit", () => {
    const second = openDb(path.join(root, "mnemo.db"));
    second.pragma("busy_timeout = 0");
    const other = new OperationLog(subject, second);
    try {
      db.exec("BEGIN IMMEDIATE");
      expect(() => other.commit(input)).toThrow(/locked/);
      expect(fs.existsSync(logFile)).toBe(false);
      db.exec("ROLLBACK");
      fs.writeFileSync(objectFile, toStableJson({ ...before, title: "External" }));
      expect(() => other.commit(input)).toThrow(/changed on disk/);
      expect(JSON.parse(fs.readFileSync(objectFile, "utf8")).title).toBe("External");
      expect(fs.existsSync(pendingFile)).toBe(false);
    } finally {
      if (db.inTransaction) db.exec("ROLLBACK");
      second.close();
    }
  });

  it("compacts older rows by count and age without touching object content", () => {
    let clock = 1_790_000_000_000;
    const retained = new OperationLog(subject, db, {
      now: () => new Date(clock),
      retention: { maxEntries: 2, maxAgeMs: 100 },
    });
    let current = before;
    for (const [index, offset] of [0, 20, 40, 150].entries()) {
      if (index) clock += offset;
      const next = { ...current, title: `Edit ${index}` };
      retained.commit({
        objectId: "learn",
        author: "user",
        operationId: `id${index}`,
        before: current,
        after: next,
      });
      current = next;
      if (index === 2)
        expect(retained.history("learn").map(({ id }) => id)).toEqual(["id1", "id2"]);
    }
    expect(retained.history("learn").map(({ id }) => id)).toEqual(["id3"]);
    expect(fs.readFileSync(logFile, "utf8").trim().split("\n")).toHaveLength(1);
    expect(JSON.parse(fs.readFileSync(objectFile, "utf8"))).toEqual(current);
  });

  it.each([
    "before-write",
    "after-write",
    "partial-append",
    "after-append",
    "diverged",
    "unknown-tail",
  ] as const)("recovers %s without writing unknown object bytes", (phase) => {
    const record = log.commit(input);
    const bytes = fs.readFileSync(logFile);
    const word = bytes.indexOf(Buffer.from("Änderung"));
    expect(word).toBeGreaterThan(0);
    fs.writeFileSync(pendingFile, bytes);
    if (phase === "before-write") fs.writeFileSync(objectFile, toStableJson(before));
    if (phase === "diverged")
      fs.writeFileSync(objectFile, toStableJson({ ...before, title: "External" }));
    // Exercise a torn UTF-8 codepoint, not only an incomplete JSON token.
    if (phase === "partial-append") fs.writeFileSync(logFile, bytes.subarray(0, word + 1));
    else if (phase === "unknown-tail") fs.writeFileSync(logFile, "unrecognized");
    else if (phase !== "after-append") fs.writeFileSync(logFile, "");
    const canonical = fs.readFileSync(objectFile, "utf8");
    const logBeforeRecovery = fs.readFileSync(logFile);
    const expected =
      phase === "before-write"
        ? "discarded"
        : phase === "diverged" || phase === "unknown-tail"
          ? "conflict"
          : "finalized";
    expect(log.recover()).toEqual([
      expect.objectContaining({ objectId: "learn", status: expected }),
    ]);
    expect(fs.readFileSync(objectFile, "utf8")).toBe(canonical);
    if (expected === "conflict") {
      expect(fs.existsSync(pendingFile)).toBe(true);
      expect(fs.readFileSync(logFile)).toEqual(logBeforeRecovery);
      expect(() => log.commit(input)).toThrow(ConflictError);
    } else {
      expect(fs.existsSync(pendingFile)).toBe(false);
      expect(log.history("learn")).toEqual(expected === "finalized" ? [record] : []);
      expect(log.recover()).toEqual([]);
    }
  });
});
