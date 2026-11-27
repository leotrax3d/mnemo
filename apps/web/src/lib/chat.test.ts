import { describe, expect, it } from "vitest";
import { isMnemoTool, viewFromEntry } from "@/lib/chat-view";
import { objectMeta } from "@/lib/objects";
import { relativeTime } from "@/lib/time";
import { applyEvent, type LiveTurn } from "@/stores/chat-live";
import { withClosed, withOpened } from "@/stores/ui";

const empty: LiveTurn = { turnId: "t", parts: [], tools: {}, errors: [], running: true };

describe("live turn reducer", () => {
  it("merges text deltas and keeps tool calls in order", () => {
    let s = applyEvent(empty, { type: "text", delta: "Making " });
    s = applyEvent(s, { type: "text", delta: "cards." });
    s = applyEvent(s, { type: "tool_call", id: "c1", name: "create_deck", input: {} });
    s = applyEvent(s, { type: "tool_result", id: "c1", ok: true, summary: "{}", objectId: "d1" });
    s = applyEvent(s, { type: "text", delta: "Done." });
    s = applyEvent(s, { type: "error", message: "boom" });
    expect(s.parts).toEqual([
      { type: "text", text: "Making cards." },
      { type: "tool", id: "c1" },
      { type: "text", text: "Done." },
    ]);
    expect(s.tools.c1).toMatchObject({ name: "create_deck", ok: true, objectId: "d1" });
    expect(s.errors).toEqual(["boom"]);
    expect(empty.parts).toEqual([]);
  });
});

describe("transcript view", () => {
  it("uses saved parts, or text then tools for old entries", () => {
    const base = {
      kind: "assistant" as const,
      id: "a",
      at: "",
      text: "Hi",
      tools: [{ id: "c1", name: "create_deck" }],
    };
    expect(viewFromEntry(base).parts).toEqual([
      { type: "text", text: "Hi" },
      { type: "tool", id: "c1" },
    ]);
    const withParts = {
      ...base,
      parts: [
        { type: "tool" as const, id: "c1" },
        { type: "text" as const, text: "Hi" },
      ],
      error: "x",
      interrupted: true,
    };
    expect(viewFromEntry(withParts)).toMatchObject({
      parts: withParts.parts,
      errors: ["x"],
      interrupted: true,
    });
  });

  it("only mnemo tools are shown", () => {
    expect(isMnemoTool("create_deck")).toBe(true);
    expect(isMnemoTool("Skill")).toBe(false);
    expect(isMnemoTool("Read")).toBe(false);
  });
});

describe("canvas tabs", () => {
  it("opens without duplicates and closes to a neighbour", () => {
    let t = withOpened(undefined, "a");
    t = withOpened(t, "b");
    t = withOpened(t, "a");
    expect(t).toEqual({ ids: ["a", "b"], active: "a" });
    t = withOpened(t, "c");
    expect(withClosed(t, "c")).toEqual({ ids: ["a", "b"], active: "b" });
    expect(withClosed(t, "a")).toEqual({ ids: ["b", "c"], active: "c" });
    expect(withClosed({ ids: ["a"], active: "a" }, "a")).toEqual({ ids: [], active: null });
  });
});

describe("labels", () => {
  it("formats object meta lines", () => {
    expect(objectMeta("deck", 24)).toBe("Deck · 24 cards");
    expect(objectMeta("mindmap", 1)).toBe("Mind map · 1 node");
  });

  it("formats relative times", () => {
    const now = new Date("2026-11-27T10:00:00Z");
    expect(relativeTime("2026-11-27T09:55:00Z", now)).toBe("5 minutes ago");
    expect(relativeTime("2026-11-26T10:00:00Z", now)).toBe("yesterday");
    expect(relativeTime("2026-11-27T09:59:58Z", now)).toBe("now");
  });
});
