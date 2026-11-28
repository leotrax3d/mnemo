import { z } from "zod";
import { PROVIDER_IDS } from "./chat.js";
import { DIRECTIONS, type Direction } from "./review.js";
import { IdSchema, type LearningObject } from "./schemas.js";

/**
 * Confusion detection: a wrong typed answer that matches another item's answer (answering
 * "meiosis" on the mitosis card) is logged as a pair. Pairs seen CONFUSION_THRESHOLD times are
 * shown as "often confused with …" and suggested for a comparison card.
 */

export const CONFUSION_THRESHOLD = 3;

export const ReportConfusionBody = z.strictObject({
  objectId: IdSchema,
  itemId: IdSchema,
  direction: z.enum(DIRECTIONS).default("fwd"),
  given: z.string().trim().min(1).max(500),
});
export type ReportConfusionBody = z.infer<typeof ReportConfusionBody>;

export const ItemRefSchema = z.strictObject({ objectId: IdSchema, itemId: IdSchema });
export type ItemRef = z.infer<typeof ItemRefSchema>;
export const DismissConfusionBody = z.strictObject({ a: ItemRefSchema, b: ItemRefSchema });

export interface ConfusionItem extends ItemRef {
  /** Prompt side, shortened ("Mitosis"). */
  label: string;
  answer: string;
}

export interface ConfusionPair {
  a: ConfusionItem;
  b: ConfusionItem;
  count: number;
  lastAt: string;
}

export interface ConfusionReport {
  /** The other item the answer belongs to, if any. */
  match: ConfusionItem | null;
  count: number;
  /** The pair just crossed the threshold. */
  suggest: boolean;
}

const ARTICLES = new Set([
  "a",
  "an",
  "the",
  "der",
  "die",
  "das",
  "ein",
  "eine",
  "den",
  "dem",
  "des",
  "le",
  "la",
  "les",
  "l",
  "un",
  "une",
  "el",
  "los",
  "las",
  "una",
  "il",
  "lo",
  "gli",
]);

/** Lowercase, no accents, no Markdown/punctuation, no leading article, single spaces. */
export function normalizeAnswer(s: string): string {
  const words = s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[`*_~$\\]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim()
    .split(" ")
    .filter(Boolean);
  if (words.length > 1 && ARTICLES.has(words[0] ?? "")) words.shift();
  return words.join(" ");
}

function levenshtein(a: string, b: string): number {
  if (a === b) return 0;
  const prev = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    let diag = prev[0] ?? 0;
    prev[0] = i;
    for (let j = 1; j <= b.length; j++) {
      const up = prev[j] ?? 0;
      prev[j] = Math.min(up + 1, (prev[j - 1] ?? 0) + 1, diag + (a[i - 1] === b[j - 1] ? 0 : 1));
      diag = up;
    }
  }
  return prev[b.length] ?? 0;
}

/** Same answer after normalizing; one typo allowed from 5 letters on. Long answers don't count. */
export function answersMatch(given: string, answer: string): boolean {
  const g = normalizeAnswer(given);
  const a = normalizeAnswer(answer);
  if (!g || !a || a.split(" ").length > 6) return false;
  if (g === a) return true;
  return a.length >= 5 && levenshtein(g, a) <= 1;
}

const short = (s: string, max = 60) => {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
};

/** Every item's expected answer per direction, with a short label (the prompt side). */
export function answerCandidates(
  objects: readonly LearningObject[],
): (ConfusionItem & { direction: Direction })[] {
  const out: (ConfusionItem & { direction: Direction })[] = [];
  for (const o of objects) {
    if (o.type === "deck") {
      for (const c of o.cards) {
        if (c.kind === "cloze") continue;
        out.push({
          objectId: o.id,
          itemId: c.id,
          direction: "fwd",
          label: short(c.front),
          answer: c.back,
        });
        if (c.kind === "reverse")
          out.push({
            objectId: o.id,
            itemId: c.id,
            direction: "rev",
            label: short(c.back),
            answer: c.front,
          });
      }
    } else if (o.type === "vocab") {
      for (const e of o.entries) {
        out.push({
          objectId: o.id,
          itemId: e.id,
          direction: "fwd",
          label: short(e.term),
          answer: e.translation,
        });
        out.push({
          objectId: o.id,
          itemId: e.id,
          direction: "rev",
          label: short(e.translation),
          answer: e.term,
        });
      }
    }
  }
  return out;
}

/**
 * The item whose answer `given` matches, when it isn't the expected item's own answer.
 * Prefers the same direction (a translation for a translation).
 */
export function findConfusion(
  given: string,
  expected: ItemRef & { direction: Direction },
  candidates: readonly (ConfusionItem & { direction: Direction })[],
): ConfusionItem | null {
  const own = candidates.find(
    (c) =>
      c.objectId === expected.objectId &&
      c.itemId === expected.itemId &&
      c.direction === expected.direction,
  );
  if (own && answersMatch(given, own.answer)) return null;
  const others = candidates.filter(
    (c) =>
      !(c.objectId === expected.objectId && c.itemId === expected.itemId) &&
      answersMatch(given, c.answer),
  );
  const hit = others.find((c) => c.direction === expected.direction) ?? others[0];
  if (!hit) return null;
  return { objectId: hit.objectId, itemId: hit.itemId, label: hit.label, answer: hit.answer };
}

export const itemKey = (r: ItemRef) => `${r.objectId}:${r.itemId}`;

/** Order-independent pair key. */
export function pairKeys(x: ItemRef, y: ItemRef): [string, string] {
  const a = itemKey(x);
  const b = itemKey(y);
  return a < b ? [a, b] : [b, a];
}

/* ------------------------------------------------------------------ Feynman mode */

/** "Explain it in your own words": the agent checks the explanation against the sources. */
export const FeynmanBody = z.strictObject({
  topic: z.string().trim().min(1).max(200),
  explanation: z.string().trim().min(20, "explain in at least a sentence or two").max(8000),
  provider: z.enum(PROVIDER_IDS).optional(),
});
export type FeynmanBody = z.infer<typeof FeynmanBody>;

export interface FeynmanResult {
  covered: string[];
  gaps: string[];
  misconceptions: { claim: string; correction: string }[];
  /** One encouraging sentence. */
  feedback: string;
  /** Sources the check was grounded in (titles). */
  sources: string[];
}
