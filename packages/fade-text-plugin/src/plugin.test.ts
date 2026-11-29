import type { PluginCreateElement, PluginObject } from "@mnemo/core";
import { describe, expect, it, vi } from "vitest";
import created from "../examples/create-from-passage.json";
import updated from "../examples/update-reordered-passage.json";
import {
  answerMatches,
  fadeTextSchema,
  gradePass,
  hiddenTerms,
  lintFadeText,
  saveInput,
  updateInput,
  type FadeText,
} from "./fade-text.js";
import plugin from "./plugin.js";

const { title, ...data } = saveInput.parse(created);
const object: PluginObject<FadeText> = { id: updated.id, type: "@mnemo/fade_text", title, data };
const h: PluginCreateElement = (type, props, ...children) => ({
  type,
  props: props ?? {},
  children,
});

describe("progressive cloze", () => {
  it("validates the example tools and keeps IDs stable when the source changes", () => {
    expect(updateInput.parse(updated).keyTerms.map(({ id }) => id)).toEqual(
      data.keyTerms.map(({ id }) => id),
    );
    expect(updated.text).not.toBe(data.text);
    expect(lintFadeText(data)).toEqual([]);
  });

  it("rejects duplicate IDs, overlapping spans and invalid UTF-16 boundaries", () => {
    const text = "🚀 flight patterns";
    const valid = { id: "rocket", term: "🚀 flight", start: 0, end: 9 };
    expect(fadeTextSchema.safeParse({ text, keyTerms: [valid] }).success).toBe(true);
    for (const keyTerms of [
      [valid, { id: "rocket", term: "patterns", start: 10, end: 18 }],
      [valid, { id: "overlap", term: "flight", start: 3, end: 9 }],
      [{ ...valid, start: 1 }],
      [{ ...valid, end: 100 }],
      [{ ...valid, term: "a rocket" }],
    ]) {
      expect(fadeTextSchema.safeParse({ text, keyTerms }).success).toBe(false);
    }
  });

  it("hides a deterministic growing subset while keeping source order within a pass", () => {
    expect(hiddenTerms(data, 0).map(({ id }) => id)).toEqual(["light"]);
    expect(hiddenTerms(data, 1).map(({ id }) => id)).toEqual(["light", "sugar"]);
    expect(hiddenTerms(data, 2).map(({ id }) => id)).toEqual(["pigment", "light", "sugar"]);
    expect(hiddenTerms(data, 3)).toHaveLength(4);
  });

  it("accepts equivalent versions of a term without accepting incomplete answers", () => {
    expect(answerMatches("  RESUME. ", "résumé")).toBe(true);
    expect(answerMatches("CO2", "CO₂")).toBe(true);
    expect(answerMatches("  light   reactions ", "light reactions")).toBe(true);
    expect(answerMatches("reac", "reactions")).toBe(false);
    expect(answerMatches("  ", "oxygen")).toBe(false);
    expect(gradePass(data, 1, { answer_light: "SUNLIGHT" }).map(({ correct }) => correct)).toEqual([
      true,
      false,
    ]);
  });

  it("checks the current pass before advancing and exposes contextual FSRS items", () => {
    const initialView = JSON.stringify(plugin.renderer({ object, state: null, createElement: h }));
    expect(initialView).toContain("answer_light");
    expect(initialView).not.toContain("sunlight");
    expect(plugin.action({ object, state: null, action: "next", fields: {} })).toEqual({ pass: 0 });
    const recordAttempt = vi.fn();
    const state = plugin.action({
      object,
      state: null,
      action: "grade",
      recordAttempt,
      fields: { answer_light: "Sunlight.", answer_gas: "not hidden yet" },
    });
    expect(state).toEqual({ pass: 0, answers: { answer_light: "Sunlight." } });
    expect(recordAttempt).toHaveBeenCalledExactlyOnceWith({
      items: [{ id: "light", correct: true }],
    });
    const gradedView = JSON.stringify(plugin.renderer({ object, state, createElement: h }));
    expect(gradedView).toContain("1 of 1 correct");
    expect(plugin.action({ object, state, action: "next", fields: {} })).toEqual({ pass: 1 });
    const reviews = plugin.review(object);
    expect(reviews.map(({ id }) => id)).toEqual(data.keyTerms.map(({ id }) => id));
    expect(reviews[0]?.prompt).toContain("capture […]");
    expect(reviews[0]?.answer).toBe("sunlight");
  });
});
