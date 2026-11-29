/**
 * Keyboard shortcuts: definitions, a tiny binding syntax and a sequence matcher.
 *
 * Binding syntax: chords separated by a space (`"g w"` = G, then W within a second). A chord is
 * modifiers and a key joined by `+`: `"mod+k"` (Ctrl, or ⌘ on macOS), `"alt+n"`, `"shift+r"`,
 * `"?"`, `"space"`, `"escape"`. `#` stands for any digit 1-9 (`"mod+#"` = Ctrl+1…9).
 */
import type { MessageKey } from "@/i18n";

export const SHORTCUT_IDS = [
  "palette.open",
  "help.open",
  "nav.workspace",
  "nav.review",
  "nav.stats",
  "chat.new",
  "canvas.tab",
  "object.undo",
  "object.redo",
  "theme.toggle",
  "review.reveal",
  "review.again",
  "review.hard",
  "review.good",
  "review.easy",
  "review.tutor",
  "review.close",
] as const;
export type ShortcutId = (typeof SHORTCUT_IDS)[number];

/** Global shortcuts work anywhere in the app; review shortcuts only in a review session. */
export type ShortcutScope = "global" | "review";

export interface ShortcutDef {
  id: ShortcutId;
  scope: ShortcutScope;
  group: "general" | "navigation" | "canvas" | "review";
  label: MessageKey;
  default: string;
  /** Fires while focus is in a text field (only chords with Ctrl/⌘, never plain keys). */
  inInputs?: boolean;
}

export const SHORTCUTS: readonly ShortcutDef[] = [
  {
    id: "palette.open",
    scope: "global",
    group: "general",
    label: "keys.palette",
    default: "mod+k",
    inInputs: true,
  },
  { id: "help.open", scope: "global", group: "general", label: "keys.help", default: "?" },
  { id: "theme.toggle", scope: "global", group: "general", label: "keys.theme", default: "g t" },
  {
    id: "nav.workspace",
    scope: "global",
    group: "navigation",
    label: "keys.workspace",
    default: "g w",
  },
  { id: "nav.review", scope: "global", group: "navigation", label: "keys.review", default: "g r" },
  { id: "nav.stats", scope: "global", group: "navigation", label: "keys.stats", default: "g s" },
  { id: "chat.new", scope: "global", group: "navigation", label: "keys.newChat", default: "mod+n" },
  { id: "canvas.tab", scope: "global", group: "canvas", label: "keys.tab", default: "mod+#" },
  {
    id: "object.undo",
    scope: "global",
    group: "canvas",
    label: "keys.undoObject",
    default: "mod+z",
  },
  {
    id: "object.redo",
    scope: "global",
    group: "canvas",
    label: "keys.redoObject",
    default: "mod+shift+z",
  },
  { id: "review.reveal", scope: "review", group: "review", label: "keys.reveal", default: "space" },
  { id: "review.again", scope: "review", group: "review", label: "grade.again", default: "1" },
  { id: "review.hard", scope: "review", group: "review", label: "grade.hard", default: "2" },
  { id: "review.good", scope: "review", group: "review", label: "grade.good", default: "3" },
  { id: "review.easy", scope: "review", group: "review", label: "grade.easy", default: "4" },
  { id: "review.tutor", scope: "review", group: "review", label: "keys.tutor", default: "t" },
  {
    id: "review.close",
    scope: "review",
    group: "review",
    label: "keys.closeReview",
    default: "escape",
  },
];

export function shortcutDef(id: ShortcutId): ShortcutDef {
  const def = SHORTCUTS.find((s) => s.id === id);
  if (!def) throw new Error(`unknown shortcut ${id}`);
  return def;
}

/* ------------------------------------------------------------------ chords */

export interface Chord {
  mod: boolean;
  alt: boolean;
  shift: boolean;
  /** Lowercase key name: "k", "?", "space", "escape", "#" (any digit). */
  key: string;
}

const NAMED: Record<string, string> = {
  " ": "space",
  spacebar: "space",
  esc: "escape",
  arrowup: "up",
  arrowdown: "down",
  arrowleft: "left",
  arrowright: "right",
};
const MODIFIER_KEYS = new Set(["control", "meta", "alt", "shift", "altgraph", "os"]);

function normKey(key: string): string {
  const k = key.toLowerCase();
  return NAMED[k] ?? k;
}

/** Symbols typed with Shift on common layouts; Shift is ignored when matching them. */
function isSymbol(key: string): boolean {
  return key.length === 1 && !/[a-z0-9#]/.test(key);
}

export function parseChord(text: string): Chord | null {
  const parts = text.trim().toLowerCase().split("+");
  // "mod++" or "+" means the plus key.
  const key = text.endsWith("++") || text === "+" ? "+" : parts.pop();
  if (!key) return null;
  const mods = new Set(text.endsWith("++") ? parts.slice(0, -1) : parts);
  for (const m of mods) if (!["mod", "ctrl", "cmd", "alt", "shift"].includes(m)) return null;
  return {
    mod: mods.has("mod") || mods.has("ctrl") || mods.has("cmd"),
    alt: mods.has("alt"),
    shift: mods.has("shift"),
    key: normKey(key),
  };
}

export function parseBinding(text: string): Chord[] | null {
  const chords = text.trim().split(/\s+/).filter(Boolean).map(parseChord);
  if (chords.length === 0 || chords.length > 2 || chords.some((c) => c === null)) return null;
  return chords as Chord[];
}

export function chordToString(c: Chord): string {
  return [c.mod && "mod", c.alt && "alt", c.shift && "shift", c.key].filter(Boolean).join("+");
}

/** The chord of a key event, or null for a lone modifier press. */
export function eventChord(
  e: Pick<KeyboardEvent, "key" | "ctrlKey" | "metaKey" | "altKey" | "shiftKey">,
): Chord | null {
  const key = normKey(e.key);
  if (MODIFIER_KEYS.has(key)) return null;
  return { mod: e.ctrlKey || e.metaKey, alt: e.altKey, shift: e.shiftKey, key };
}

/** Does a pressed chord match a binding chord? Returns the digit for `#`, true, or false. */
export function chordMatches(binding: Chord, pressed: Chord): number | boolean {
  if (binding.mod !== pressed.mod || binding.alt !== pressed.alt) return false;
  if (!isSymbol(binding.key) && binding.shift !== pressed.shift) return false;
  if (binding.key === "#") {
    const d = Number(pressed.key);
    return /^[1-9]$/.test(pressed.key) ? d : false;
  }
  return binding.key === pressed.key;
}

/** A problem with a binding the user typed, or null. */
export function bindingProblem(
  text: string,
  def: Pick<ShortcutDef, "id" | "inInputs">,
): string | null {
  const chords = parseBinding(text);
  if (!chords) return "invalid";
  if (def.id === "canvas.tab" && (chords.length !== 1 || chords[0]?.key !== "#"))
    return "needsDigit";
  if (def.id !== "canvas.tab" && chords.some((c) => c.key === "#")) return "digitOnlyTabs";
  if (def.inInputs && !chords.every((c) => c.mod)) return "needsMod";
  return null;
}

/* ------------------------------------------------------------------ bindings */

export type Bindings = Record<ShortcutId, string>;

export function resolveBindings(overrides: Partial<Record<ShortcutId, string>>): Bindings {
  const out = {} as Bindings;
  for (const s of SHORTCUTS) {
    const o = overrides[s.id];
    out[s.id] = o && parseBinding(o) ? o : s.default;
  }
  return out;
}

/**
 * Shortcuts whose bindings collide in the same scope: equal, or one is the first chord of a
 * sequence (then the sequence could never fire). Review shortcuts are checked against global ones
 * too, since both are active during a review.
 */
export function conflicts(bindings: Bindings): [ShortcutId, ShortcutId][] {
  const out: [ShortcutId, ShortcutId][] = [];
  const parsed = SHORTCUTS.map((s) => ({ s, chords: parseBinding(bindings[s.id]) ?? [] }));
  const same = (a: Chord, b: Chord) =>
    chordToString(a) === chordToString(b) ||
    (a.key === "#" && chordMatches(a, b) !== false) ||
    (b.key === "#" && chordMatches(b, a) !== false);
  for (let i = 0; i < parsed.length; i++) {
    for (let j = i + 1; j < parsed.length; j++) {
      const a = parsed[i];
      const b = parsed[j];
      if (!a || !b) continue;
      const [x0, y0] = [a.chords[0], b.chords[0]];
      if (!x0 || !y0 || !same(x0, y0)) continue;
      const bothLong = a.chords.length === 2 && b.chords.length === 2;
      if (!bothLong || same(a.chords[1] as Chord, b.chords[1] as Chord)) out.push([a.s.id, b.s.id]);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ matcher */

export const SEQUENCE_MS = 1000;

export type MatchResult = { id: ShortcutId; digit?: number } | "pending" | null;

/**
 * Feeds key chords and reports which shortcut fired. A first chord that starts a sequence
 * returns "pending" and waits up to `SEQUENCE_MS` for the second.
 */
export class SequenceMatcher {
  #pending: { chord: Chord; at: number } | null = null;

  reset(): void {
    this.#pending = null;
  }

  feed(
    pressed: Chord,
    candidates: readonly { id: ShortcutId; chords: Chord[] }[],
    now: number,
  ): MatchResult {
    const prev =
      this.#pending && now - this.#pending.at <= SEQUENCE_MS ? this.#pending.chord : null;
    this.#pending = null;
    if (prev) {
      for (const c of candidates) {
        const [a, b] = c.chords;
        if (c.chords.length === 2 && a && b && chordMatches(a, prev) && chordMatches(b, pressed)) {
          return { id: c.id };
        }
      }
    }
    for (const c of candidates) {
      const [a] = c.chords;
      if (c.chords.length !== 1 || !a) continue;
      const hit = chordMatches(a, pressed);
      if (hit !== false) return typeof hit === "number" ? { id: c.id, digit: hit } : { id: c.id };
    }
    if (
      candidates.some(
        (c) => c.chords.length === 2 && c.chords[0] && chordMatches(c.chords[0], pressed),
      )
    ) {
      this.#pending = { chord: pressed, at: now };
      return "pending";
    }
    return null;
  }
}

/* ------------------------------------------------------------------ display */

export function isMac(): boolean {
  return typeof navigator !== "undefined" && /Mac|iPhone|iPad/.test(navigator.platform);
}

const KEY_LABEL: Record<string, string> = {
  space: "Space",
  escape: "Esc",
  enter: "Enter",
  up: "↑",
  down: "↓",
  left: "←",
  right: "→",
  "#": "1–9",
};

/** Key caps per chord, e.g. [["Ctrl", "K"]] or [["G"], ["W"]]. */
export function bindingKeys(text: string, mac = isMac()): string[][] {
  const chords = parseBinding(text) ?? [];
  return chords.map((c) => [
    ...(c.mod ? [mac ? "⌘" : "Ctrl"] : []),
    ...(c.alt ? [mac ? "⌥" : "Alt"] : []),
    ...(c.shift ? [mac ? "⇧" : "Shift"] : []),
    KEY_LABEL[c.key] ?? (c.key.length === 1 ? c.key.toUpperCase() : c.key),
  ]);
}

/** "Ctrl K", "G then W". */
export function formatBinding(text: string, mac = isMac()): string {
  return bindingKeys(text, mac)
    .map((keys) => keys.join(mac ? "" : " "))
    .join(" then ");
}

/** Focus is in something that takes text: inputs, textareas, selects, editable elements. */
export function isTypingTarget(target: EventTarget | null): boolean {
  const el = target as HTMLElement | null;
  if (!el || typeof el.closest !== "function") return false;
  return Boolean(
    el.closest(
      "input, textarea, select, [contenteditable=''], [contenteditable=true], [role=textbox]",
    ),
  );
}
