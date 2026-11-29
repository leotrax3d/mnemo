import { describe, expect, it } from "vitest";
import { historyActions, type HistoryEntry } from "./object-history";

function change(
  id: string,
  before: string,
  after: string,
  replay?: HistoryEntry["replay"],
): HistoryEntry {
  return {
    id,
    author: "user",
    groupId: id,
    ts: "2026-11-29T00:00:00Z",
    beforeRevision: before,
    afterRevision: after,
    ...(replay ? { replay } : {}),
  };
}

describe("object history actions", () => {
  const first = change("first", "a", "b");
  const second = change("second", "b", "c");
  const undone = change("undo", "c", "b", { action: "undo", operationId: second.id });

  it("uses persisted inverse markers to offer undo and redo after refresh", () => {
    expect(
      historyActions({ exists: true, revision: "b", operations: [undone, second, first] }),
    ).toEqual({ undo: first, redo: second });
    const redone = change("redo", "b", "c", { action: "redo", operationId: second.id });
    expect(
      historyActions({ exists: true, revision: "c", operations: [redone, undone, second, first] }),
    ).toEqual({ undo: second });
  });

  it("keeps a deliberate edit as a change even if it restores an identical digest", () => {
    const manual = change("manual", "c", "b");
    expect(
      historyActions({ exists: true, revision: "b", operations: [manual, second, first] }),
    ).toEqual({ undo: manual });
  });

  it("clears redo on a new change and declines actions when the actual disk revision diverged", () => {
    const fresh = change("fresh", "b", "d");
    expect(
      historyActions({ exists: true, revision: "d", operations: [fresh, undone, second, first] }),
    ).toEqual({ undo: fresh });
    expect(
      historyActions({ exists: true, revision: "external", operations: [undone, second, first] }),
    ).toEqual({});
  });

  it("does not cross an external history gap", () => {
    const later = change("later", "x", "y");
    const undoneLater = change("back", "y", "x", { action: "undo", operationId: later.id });
    expect(
      historyActions({
        exists: true,
        revision: "x",
        operations: [undoneLater, later, second, first],
      }),
    ).toEqual({ redo: later });
  });
});
