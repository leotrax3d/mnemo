import { describe, expect, it } from "vitest";
import {
  emptySubjectStructure,
  moveStructureEntry,
  parseSubjectStructure,
} from "./subject-structure.js";

const root = parseSubjectStructure({
  schemaVersion: 1,
  future: { keep: true },
  groups: [
    {
      kind: "group",
      id: "science",
      name: "Sciences",
      children: [
        { kind: "subject", id: "bio", futureSetting: "keep this too" },
        { kind: "group", id: "physics", name: "Physics", children: [] },
        { kind: "subject", id: "chem" },
      ],
    },
    { kind: "group", id: "art", name: "Arts", children: [] },
  ],
});

describe("subject structure", () => {
  it("starts empty and requires a group for each subject", () => {
    expect(emptySubjectStructure()).toEqual({ schemaVersion: 1, groups: [] });
    expect(() => moveStructureEntry(root, "bio", null, 0)).toThrow(/belong to a group/);
  });

  it("moves between nested groups while preserving unknown fields and source order", () => {
    const moved = moveStructureEntry(root, "bio", "physics", 0);
    expect(moved).toMatchObject({
      future: { keep: true },
      groups: [
        {
          children: [
            { id: "physics", children: [{ id: "bio", futureSetting: "keep this too" }] },
            { id: "chem" },
          ],
        },
        { id: "art" },
      ],
    });
    expect(root.groups[0]?.children.map((entry) => entry.id)).toEqual(["bio", "physics", "chem"]);
  });

  it("reorders inside a parent using final indices", () => {
    const moved = moveStructureEntry(root, "bio", "science", 2);
    expect(moved.groups[0]?.children.map((entry) => entry.id)).toEqual(["physics", "chem", "bio"]);
    const groups = moveStructureEntry(root, "science", null, 1);
    expect(groups.groups.map((entry) => entry.id)).toEqual(["art", "science"]);
  });

  it("rejects duplicate references, invalid positions and cycles", () => {
    expect(() =>
      parseSubjectStructure({ schemaVersion: 1, groups: [...root.groups, ...root.groups] }),
    ).toThrow(/Duplicate/);
    expect(() => moveStructureEntry(root, "bio", "art", 1)).toThrow(/Invalid position/);
    expect(() => moveStructureEntry(root, "science", "science", 0)).toThrow(/descendants/);
    expect(() => moveStructureEntry(root, "science", "physics", 0)).toThrow(/descendants/);
    expect(() => moveStructureEntry(root, "bio", "chem", 0)).toThrow(/Destination group not found/);
  });
});
