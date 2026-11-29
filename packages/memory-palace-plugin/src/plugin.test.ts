import type { PluginApi, PluginCreateElement, PluginObject } from "@mnemo/core";
import { describe, expect, it, vi } from "vitest";
import createExample from "../examples/create-planets.json";
import updateExample from "../examples/update-library-dates.json";
import {
  lintPalace,
  palaceSchema,
  saveInput,
  updateInput,
  walkPalace,
  type MemoryPalace,
} from "./palace.js";
import plugin from "./plugin.js";

const { id, title, ...data } = updateInput.parse(updateExample);
const object: PluginObject<MemoryPalace> = { id, title, type: "@mnemo/memory_palace", data };
const h: PluginCreateElement = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children,
});
const view = (state: unknown = null) =>
  JSON.stringify(plugin.renderer({ object, state, createElement: h }));

describe("memory palace", () => {
  it("creates a route and walks loci in explicit order regardless of array order", () => {
    const { title, ...palace } = saveInput.parse(createExample);
    const saved = { ...object, title, data: palace };
    const save = vi.fn(() => saved);
    const api: PluginApi<MemoryPalace> = {
      storage: { save, get: () => saved, list: () => [saved], remove: vi.fn() },
      events: { emit: vi.fn() },
    };
    expect(plugin.tools.create.run({ title, ...palace }, api)).toEqual({ id, count: 2, lint: [] });
    expect(walkPalace(palace).map(({ locus }) => locus)).toEqual(["Doormat", "Coat rack"]);
    expect(plugin.tools.update.run(updateInput.parse(updateExample), api)).toEqual({
      id,
      count: 2,
      lint: [],
    });
    expect(save).toHaveBeenLastCalledWith({ id, title: object.title, data });
  });

  it("skips unoccupied loci and reuses stable IDs for review", () => {
    expect(plugin.review(object)).toEqual([
      { id: "moon-landing", prompt: "Lobby · Information desk", answer: "20 July 1969" },
      { id: "wall-opening", prompt: "Reading room · Wall clock", answer: "9 November 1989" },
    ]);
    const empty = { ...object, data: { ...data, placements: [] } };
    expect(plugin.review(empty)).toEqual([]);
    expect(
      JSON.stringify(plugin.renderer({ object: empty, state: null, createElement: h })),
    ).toContain("Add a memory to a locus to start practicing.");
  });

  it("rejects dangling or duplicate placements and ambiguous locus ordering", () => {
    const [first, second] = data.placements;
    const [lobby, readingRoom] = data.rooms;
    if (!first || !second || !lobby || !readingRoom) throw new Error("Incomplete fixture");
    for (const invalid of [
      { placements: [{ ...first, lociId: "outside" }] },
      { placements: [first, { ...second, lociId: first.lociId }] },
      { placements: [first, { ...second, itemId: first.itemId }] },
      { rooms: [lobby, { ...readingRoom, id: lobby.id }] },
      { rooms: [lobby, { ...readingRoom, loci: lobby.loci }] },
      {
        rooms: [
          { ...lobby, loci: lobby.loci.map((locus) => ({ ...locus, order: 1 })) },
          readingRoom,
        ],
      },
    ])
      expect(palaceSchema.safeParse({ ...data, ...invalid }).success).toBe(false);
  });

  it("lints leaked answers and redundant answer variants", () => {
    const flawed = palaceSchema.parse({
      ...data,
      placements: [
        { ...data.placements[0], answer: "Information desk", accepted: ["INFORMATION DESK"] },
      ],
    });
    expect(lintPalace(flawed)).toHaveLength(2);
  });

  it("accepts an explicit date variant and reveals the image only after recall", () => {
    const recordAttempt = vi.fn();
    const act = (action: string, state: unknown = null, answer = "") =>
      plugin.action({ object, state, action, fields: { answer }, recordAttempt });
    expect(view()).toContain("Information desk");
    expect(view()).not.toContain("1969");
    expect(view()).not.toContain("astronaut");
    expect(view()).not.toContain("Wall clock");
    const blank = act("check:moon-landing");
    expect(view(blank)).toContain("Enter an answer");
    expect(recordAttempt).not.toHaveBeenCalled();

    const recalled = act("check:moon-landing", blank, " JULY   20, 1969 ");
    expect(recalled).toEqual({ index: 0, result: "correct" });
    expect(view(recalled)).toContain("astronaut");
    expect(view(recalled)).toContain("20 July 1969");
    expect(recordAttempt).toHaveBeenCalledExactlyOnceWith({
      items: [{ id: "moon-landing", correct: true }],
    });
    act("reveal:moon-landing", recalled);
    const last = act("next:moon-landing", recalled);
    expect(view(last)).toContain("Wall clock");
    expect(view(last)).not.toContain("1969");
    act("reveal:moon-landing", last);
    expect(recordAttempt).toHaveBeenCalledTimes(1);
    const revealed = act("reveal:wall-opening", last);
    expect(recordAttempt).toHaveBeenLastCalledWith({
      items: [{ id: "wall-opening", correct: false }],
    });
    expect(view(revealed)).toContain("9 November 1989");
    const finished = act("next:wall-opening", revealed);
    expect(view(finished)).toContain("Walk complete");
    expect(act("restart", finished)).toEqual({ index: 0 });
    expect(act("check:moon-landing", null, "July 21, 1969")).toEqual({
      index: 0,
      result: "incorrect",
    });
  });
});
