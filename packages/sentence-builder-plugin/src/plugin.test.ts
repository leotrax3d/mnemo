import type { PluginAttemptOutcome, PluginCreateElement, PluginObject } from "@mnemo/core";
import { describe, expect, it, vi } from "vitest";
import createExample from "../examples/create-subject-verb.json";
import updateExample from "../examples/update-alternative-order.json";
import plugin from "./plugin.js";
import {
  gradeSentence,
  lintSentence,
  saveInput,
  sentenceBuilderSchema,
  updateInput,
  type SentenceBuilder,
} from "./sentence-builder.js";

const { id, title, ...data } = updateInput.parse(updateExample);
const object: PluginObject<SentenceBuilder> = { id, title, type: "@mnemo/sentence_builder", data };
const h: PluginCreateElement = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children,
});
const view = (state: unknown = null) =>
  JSON.stringify(plugin.renderer({ object, state, createElement: h }));
const act = (
  action: string,
  state: unknown = null,
  fields: Record<string, string> = {},
  recordAttempt?: (outcome: PluginAttemptOutcome) => void,
) => plugin.action({ object, state, action, fields, recordAttempt });
const canonical = data.tokens.map(({ id }) => id);

describe("sentence builder", () => {
  it("validates both example tool inputs and preserves IDs on updates", () => {
    const created = saveInput.parse(createExample);
    expect(created.tokens.map(({ id }) => id)).toEqual(canonical);
    expect(data.accepted.length).toBe(1);
  });

  it.each([
    { sentence: "The fox sees the dog." },
    { distractors: [{ id: "cat", text: "cats" }] },
    { distractors: [{ id: "the-lookalike", text: "the" }] },
    { accepted: [canonical] },
    { accepted: [data.accepted[0], data.accepted[0]] },
    { accepted: [canonical.slice(1)] },
    { accepted: [[...canonical.slice(0, -1), "see"]] },
    { accepted: [[...canonical.slice(0, -1), canonical[0]]] },
    { grammarNote: "   " },
  ])("rejects invalid exercise data %j", (invalid) => {
    expect(sentenceBuilderSchema.safeParse({ ...data, ...invalid }).success).toBe(false);
  });

  it("grades canonical and alternative orders, rejecting distractors and partial or repeated IDs", () => {
    expect(gradeSentence(data, canonical)).toBe(true);
    expect(gradeSentence(data, data.accepted[0] ?? [])).toBe(true);
    expect(gradeSentence(data, canonical.slice(1))).toBe(false);
    expect(gradeSentence(data, [...canonical.slice(0, -1), "see"])).toBe(false);
    expect(gradeSentence(data, [...canonical.slice(0, -1), "the-first"])).toBe(false);
    expect(gradeSentence(data, [...canonical].reverse())).toBe(false);
  });

  it("treats identical visible tiles as interchangeable", () => {
    const repeated = sentenceBuilderSchema.parse({
      ...data,
      sentence: data.sentence.toLowerCase(),
      tokens: data.tokens.map(({ id, text }) => ({ id, text: text.toLowerCase() })),
    });
    expect(
      gradeSentence(repeated, ["the-second", "cat", "verb", "the-first", ...canonical.slice(4)]),
    ).toBe(true);
  });

  it("lints exercises with no distinct words to order", () => {
    const repeating = sentenceBuilderSchema.parse({
      sentence: "ha ha",
      tokens: [
        { id: "laugh-a", text: "ha" },
        { id: "laugh-b", text: "ha" },
      ],
      distractors: [],
      accepted: [],
      grammarNote: "Repetition may convey laughter.",
    });
    expect(lintSentence(repeating)).toHaveLength(1);
    expect(lintSentence(data)).toEqual([]);
  });

  it("allows adding, moving, and removing tiles with button actions", () => {
    const first = act("add:cat");
    expect(act("add:cat", first)).toEqual(first);
    const placed = act("add:the-first", first);
    const selected = act("select:the-first", placed);
    const moved = act("earlier", selected);
    expect(moved).toEqual({ order: ["the-first", "cat"], selected: "the-first" });
    expect(act("later", moved)).toEqual(selected);
    expect(act("remove", moved)).toEqual({ order: ["cat"] });
  });

  it("supports desktop drag insertion, append and returning tiles to the bank", () => {
    const start = view();
    const source = /"action":"add:the-first","dragIndex":(\d+)/.exec(start)?.[1] ?? "";
    expect(source).not.toBe("");
    const from = { from: source };
    const inserted = act("drop:cat", { order: ["cat"] }, from);
    expect(inserted).toEqual({ order: ["the-first", "cat"] });
    const appended = act("append:", inserted, from);
    expect(appended).toEqual({ order: ["cat", "the-first"] });
    expect(act("return:", appended, from)).toEqual({ order: ["cat"] });
    expect(act("append:", inserted, { from: "-1" })).toEqual(inserted);
  });

  it("records one sentence outcome on each completed check and reveals feedback", () => {
    const recordAttempt = vi.fn();
    expect(view()).not.toContain(data.grammarNote);
    expect(view()).not.toContain(data.sentence);
    act("check", { order: canonical.slice(1) }, {}, recordAttempt);
    expect(recordAttempt).not.toHaveBeenCalled();

    const result = act("check", { order: canonical }, {}, recordAttempt);
    expect(recordAttempt).toHaveBeenCalledExactlyOnceWith({
      items: [{ id: "sentence", correct: true }],
    });
    expect(view(result)).toContain(data.grammarNote);
    expect(view(result)).toContain(data.sentence);
    act("check", result, {}, recordAttempt);
    expect(recordAttempt).toHaveBeenCalledTimes(1);
    expect(act("restart", result)).toEqual({ order: [] });

    act("check", { order: [...canonical.slice(0, -1), "see"] }, {}, recordAttempt);
    expect(recordAttempt).toHaveBeenLastCalledWith({ items: [{ id: "sentence", correct: false }] });
  });

  it("offers one review item per sentence without distractors in the prompt", () => {
    const items = plugin.review(object);
    expect(items).toHaveLength(1);
    expect(items[0]?.id).toBe("sentence");
    expect(items[0]?.answer).toContain(data.sentence);
    for (const { text } of data.distractors) expect(items[0]?.prompt).not.toContain(` ${text} `);
    for (const { text } of data.tokens) expect(items[0]?.prompt).toContain(text);
  });
});
