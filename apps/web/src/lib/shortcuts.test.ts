import { describe, expect, it } from "vitest";
import {
  SequenceMatcher,
  SHORTCUTS,
  bindingProblem,
  conflicts,
  eventChord,
  formatBinding,
  isTypingTarget,
  parseBinding,
  resolveBindings,
} from "./shortcuts";

const key = (
  k: string,
  mods: Partial<Record<"ctrlKey" | "metaKey" | "altKey" | "shiftKey", boolean>> = {},
) => {
  const c = eventChord({
    key: k,
    ctrlKey: false,
    metaKey: false,
    altKey: false,
    shiftKey: false,
    ...mods,
  });
  if (!c) throw new Error("modifier");
  return c;
};
const candidates = (b = resolveBindings({})) =>
  SHORTCUTS.filter((s) => s.scope === "global").map((s) => ({
    id: s.id,
    chords: parseBinding(b[s.id]) ?? [],
  }));

describe("shortcut bindings", () => {
  it("parses chords and sequences", () => {
    expect(parseBinding("mod+k")).toEqual([{ mod: true, alt: false, shift: false, key: "k" }]);
    expect(parseBinding("g w")?.map((c) => c.key)).toEqual(["g", "w"]);
    expect(parseBinding("a b c")).toBeNull();
    expect(parseBinding("hyper+k")).toBeNull();
    expect(formatBinding("mod+k", false)).toBe("Ctrl K");
    expect(formatBinding("mod+k", true)).toBe("⌘K");
    expect(formatBinding("g w", false)).toBe("G then W");
    expect(formatBinding("mod+#", false)).toBe("Ctrl 1–9");
  });

  it("matches single keys, sequences and digits", () => {
    const m = new SequenceMatcher();
    expect(m.feed(key("k", { ctrlKey: true }), candidates(), 0)).toEqual({ id: "palette.open" });
    expect(m.feed(key("k", { metaKey: true }), candidates(), 0)).toEqual({ id: "palette.open" });
    expect(m.feed(key("?", { shiftKey: true }), candidates(), 0)).toEqual({ id: "help.open" });
    expect(m.feed(key("g"), candidates(), 0)).toBe("pending");
    expect(m.feed(key("r"), candidates(), 500)).toEqual({ id: "nav.review" });
    expect(m.feed(key("g"), candidates(), 0)).toBe("pending");
    expect(m.feed(key("r"), candidates(), 1500)).toBeNull(); // too slow
    expect(m.feed(key("3", { ctrlKey: true }), candidates(), 0)).toEqual({
      id: "canvas.tab",
      digit: 3,
    });
    expect(m.feed(key("0", { ctrlKey: true }), candidates(), 0)).toBeNull();
    expect(m.feed(key("k"), candidates(), 0)).toBeNull();
  });

  it("uses remapped bindings and falls back from invalid ones", () => {
    const b = resolveBindings({ "nav.stats": "alt+s", "help.open": "not a++ binding x" });
    expect(b["help.open"]).toBe("?");
    const m = new SequenceMatcher();
    expect(m.feed(key("s", { altKey: true }), candidates(b), 0)).toEqual({ id: "nav.stats" });
    expect(m.feed(key("g"), candidates(b), 0)).toBe("pending");
    expect(m.feed(key("s"), candidates(b), 10)).toBeNull();
  });

  it("validates and finds conflicts", () => {
    const def = (id: string) => SHORTCUTS.find((s) => s.id === id) as (typeof SHORTCUTS)[number];
    expect(bindingProblem("k", def("palette.open"))).toBe("needsMod");
    expect(bindingProblem("alt+#", def("canvas.tab"))).toBeNull();
    expect(bindingProblem("alt+t", def("canvas.tab"))).toBe("needsDigit");
    expect(bindingProblem("#", def("nav.stats"))).toBe("digitOnlyTabs");
    expect(conflicts(resolveBindings({}))).toEqual([]);
    expect(conflicts(resolveBindings({ "nav.stats": "g r" }))).toEqual([
      ["nav.review", "nav.stats"],
    ]);
    expect(conflicts(resolveBindings({ "help.open": "g" }))).toContainEqual([
      "help.open",
      "theme.toggle",
    ]);
    expect(conflicts(resolveBindings({ "chat.new": "mod+2" }))).toEqual([
      ["chat.new", "canvas.tab"],
    ]);
    expect(conflicts(resolveBindings({ "review.tutor": "1" }))).toEqual([
      ["review.again", "review.tutor"],
    ]);
  });

  it("detects typing targets", () => {
    // No DOM in unit tests: a stand-in with closest().
    const el = (typing: boolean) =>
      ({ closest: () => (typing ? {} : null) }) as unknown as EventTarget;
    expect(isTypingTarget(el(true))).toBe(true);
    expect(isTypingTarget(el(false))).toBe(false);
    expect(isTypingTarget(null)).toBe(false);
  });
});
