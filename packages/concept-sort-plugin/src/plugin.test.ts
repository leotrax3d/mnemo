import type { PluginCreateElement, PluginObject } from "@mnemo/core";
import { describe, expect, it, vi } from "vitest";
import created from "../examples/create-from-cell-notes.json";
import updated from "../examples/update-with-vacuole.json";
import {
  conceptSortSchema,
  gradeSort,
  saveInput,
  updateInput,
  type ConceptSort,
} from "./concept-sort.js";
import plugin from "./plugin.js";

const { title, ...data } = saveInput.parse(created);
const object: PluginObject<ConceptSort> = { id: updated.id, type: "@mnemo/sort_into", title, data };
const h: PluginCreateElement = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children,
});
const action = (name: string, state: unknown = null, fields = {}) =>
  plugin.action({ object, state, action: name, fields });

describe("concept sorting", () => {
  it("keeps update example IDs and rejects duplicate labels or missing category references", () => {
    const update = updateInput.parse(updated);
    expect(update.items.slice(0, 4).map(({ id }) => id)).toEqual(data.items.map(({ id }) => id));
    expect(
      conceptSortSchema.safeParse({
        ...data,
        categories: [
          { id: "a", label: "Energy" },
          { id: "b", label: "energy" },
        ],
      }).success,
    ).toBe(false);
    expect(
      conceptSortSchema.safeParse({ ...data, categories: data.categories.slice(0, 1) }).success,
    ).toBe(false);
    expect(
      conceptSortSchema.safeParse({
        ...data,
        items: [
          ...data.items,
          {
            id: "other",
            label: "Another thing",
            categoryId: "unknown",
            explanation: "Missing category",
          },
        ],
      }).success,
    ).toBe(false);
  });

  it("supports select/place, native drop and returning an item to Unsorted", () => {
    const selected = action("select:wall");
    const placed = action("place:protect", selected);
    expect(placed).toEqual({ assignments: { wall: "protect" } });
    expect(action("drop:energy", placed, { from: "1" })).toEqual({
      assignments: { wall: "protect", chloro: "energy" },
    });
    expect(action("drop:", placed, { from: "0" })).toEqual({ assignments: {} });
    expect(action("drop:made-up", placed, { from: "0" })).toMatchObject(placed);
    expect(action("drop:energy", placed, { from: "Infinity" })).toMatchObject(placed);
  });

  it("checks complete assignments deterministically and reveals explanations only after checking", () => {
    const initial = JSON.stringify(plugin.renderer({ object, state: null, createElement: h }));
    expect(initial).toContain("Select Cell wall");
    expect(initial).not.toContain("resists swelling");
    expect(action("check")).toMatchObject({ checked: false });
    const assignments = { wall: "energy", chloro: "energy", membrane: "protect", mito: "energy" };
    expect(gradeSort(data, assignments).map(({ correct }) => correct)).toEqual([
      false,
      true,
      true,
      true,
    ]);
    const recordAttempt = vi.fn();
    plugin.action({ object, state: null, action: "check", fields: {}, recordAttempt });
    expect(recordAttempt).not.toHaveBeenCalled();
    const checked = plugin.action({
      object,
      state: { assignments },
      action: "check",
      fields: {},
      recordAttempt,
    });
    expect(recordAttempt).toHaveBeenCalledExactlyOnceWith({
      items: [
        { id: "wall", correct: false },
        { id: "chloro", correct: true },
        { id: "membrane", correct: true },
        { id: "mito", correct: true },
      ],
    });
    const result = JSON.stringify(plugin.renderer({ object, state: checked, createElement: h }));
    expect(result).toContain("3 of 4 correct");
    expect(result).toContain("Expected: Protect and support");
    expect(result).toContain("resists swelling");
    expect(action("restart", checked)).toEqual({ assignments: {} });
    expect(plugin.review(object)[0]).toEqual({
      id: "wall",
      prompt: "Which category fits Cell wall?",
      answer: "Protect and support",
    });
  });
});
