/**
 * Content-quality lint for learning objects. Schema validation says "is it well-formed";
 * lint says "is it good study material". Findings are short so an agent can fix them in the
 * same turn, and a score (0-100) backs the quality badge in the UI.
 */
import { placeholders, rangeSize } from "./math.js";
import { overlap } from "./occlusion.js";
import type { PaletteHue } from "./palette.js";
import { walkMindmap, type LearningObject } from "./schemas.js";

export type LintSeverity = "error" | "warn" | "info";

export interface LintFinding {
  /** Item path, e.g. `cards[c3]` (by item id, stable across edits) or `root`. */
  path: string;
  rule: LintRule;
  severity: LintSeverity;
  message: string;
}

export const LINT_RULES = [
  "duplicate",
  "answer-leak",
  "yes-no",
  "too-long",
  "mindmap-depth",
  "mindmap-width",
  "mindmap-empty",
  "mindmap-label",
  "mindmap-hues",
  "missing-source",
  "vocab-example",
  "empty-section",
  "duplicate-option",
  "mask-overlap",
  "no-masks",
  "static-template",
  "fixed-var",
] as const;
export type LintRule = (typeof LINT_RULES)[number];

export interface LintReport {
  score: number;
  /** Total number of findings; `findings` may be truncated. */
  total: number;
  findings: LintFinding[];
}

export interface LintOptions {
  /** The workspace has sources, so objects should cite them. */
  expectSourceRefs?: boolean;
  /** Max findings returned (all are counted in `total` and the score). Default 5. */
  limit?: number;
}

export const LINT_LIMITS = {
  backWords: 25,
  mindmapDepth: 3,
  mindmapChildren: 7,
  mindmapLabelWords: 6,
  mindmapHues: 5,
  similarity: 0.9,
} as const;

const PENALTY: Record<LintSeverity, number> = { error: 15, warn: 6, info: 2 };

/* ------------------------------------------------------------------ text helpers */

/** Lowercase, no Markdown/KaTeX/cloze syntax, no punctuation, single spaces. */
export function normalizeText(s: string): string {
  return s
    .replace(/\{\{c\d+::([^}:]+)(::[^}]*)?\}\}/g, "$1")
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[*_`#>$\\[\](){}|~^]/g, " ")
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function wordCount(s: string): number {
  const n = normalizeText(s);
  return n ? n.split(" ").length : 0;
}

function bigrams(s: string): Map<string, number> {
  const out = new Map<string, number>();
  const t = s.replace(/ /g, "");
  for (let i = 0; i < t.length - 1; i++) {
    const g = t.slice(i, i + 2);
    out.set(g, (out.get(g) ?? 0) + 1);
  }
  return out;
}

const numbers = (s: string) => (s.match(/\d+(?:[.,]\d+)?/g) ?? []).join(" ");

/**
 * Same fact twice: equal after normalization, or ≥ 90 % similar with the same numbers
 * ("after 1?" vs "after 2?" are different cards).
 */
export function isNearDuplicate(a: string, b: string): boolean {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (na === nb) return na.length > 0;
  return numbers(na) === numbers(nb) && similarity(na, nb) >= LINT_LIMITS.similarity;
}

/** Sørensen-Dice similarity over character bigrams of normalized text, 0..1. */
export function similarity(a: string, b: string): number {
  const na = normalizeText(a);
  const nb = normalizeText(b);
  if (na === nb) return 1;
  if (na.length < 2 || nb.length < 2) return 0;
  const ga = bigrams(na);
  const gb = bigrams(nb);
  let overlap = 0;
  let total = 0;
  for (const [g, n] of ga) {
    overlap += Math.min(n, gb.get(g) ?? 0);
    total += n;
  }
  for (const n of gb.values()) total += n;
  return (2 * overlap) / total;
}

/** True if `answer` (normalized, ≥ 3 chars) appears as whole words inside `question`. */
export function leaksAnswer(question: string, answer: string): boolean {
  const a = normalizeText(answer);
  const q = normalizeText(question);
  if (a.length < 3 || !q) return false;
  return ` ${q} `.includes(` ${a} `);
}

const YES_NO_START =
  /^(is|are|was|were|does|do|did|can|could|has|have|had|will|would|should|shall|may|must|ist|sind|hat|haben|kann|gibt)\b/i;

/** "Is X a Y?" style questions that can be answered by guessing yes/no. */
export function isYesNoQuestion(prompt: string): boolean {
  const t = prompt.trim();
  return t.endsWith("?") && YES_NO_START.test(t) && !/\bor\b|\boder\b/i.test(t);
}

/* ------------------------------------------------------------------ rules */

type Push = (f: Omit<LintFinding, "severity"> & { severity?: LintSeverity }) => void;

function duplicates<T extends { id: string }>(
  items: readonly T[],
  field: string,
  text: (item: T) => string,
  push: Push,
): void {
  const seen: { id: string; text: string }[] = [];
  for (const item of items) {
    const t = text(item);
    const hit = seen.find((s) => isNearDuplicate(s.text, t));
    if (hit) {
      push({
        path: `${field}[${item.id}]`,
        rule: "duplicate",
        severity: "error",
        message: `duplicates ${field}[${hit.id}]; remove or merge`,
      });
    } else {
      seen.push({ id: item.id, text: t });
    }
  }
}

function lintDeck(obj: Extract<LearningObject, { type: "deck" }>, push: Push): void {
  duplicates(obj.cards, "cards", (c) => c.front, push);
  for (const c of obj.cards) {
    const path = `cards[${c.id}]`;
    if (c.kind !== "cloze") {
      if (leaksAnswer(c.front, c.back)) {
        push({ path, rule: "answer-leak", severity: "error", message: "back appears in front" });
      }
      if (isYesNoQuestion(c.front)) {
        push({ path, rule: "yes-no", message: "yes/no question; ask for the fact itself" });
      }
      const words = wordCount(c.back);
      if (words > LINT_LIMITS.backWords) {
        push({
          path,
          rule: "too-long",
          message: `back has ${words} words (max ${LINT_LIMITS.backWords}); move details to extra`,
        });
      }
    }
  }
}

function lintVocab(obj: Extract<LearningObject, { type: "vocab" }>, push: Push): void {
  duplicates(obj.entries, "entries", (e) => e.term, push);
  const missing = obj.entries.filter((e) => !e.example);
  if (missing.length > 0) {
    const first = missing.slice(0, 3).map((e) => e.id);
    push({
      path: `entries[${first.join(",")}${missing.length > 3 ? ",…" : ""}]`,
      rule: "vocab-example",
      message: `${missing.length} entr${missing.length === 1 ? "y has" : "ies have"} no example sentence`,
    });
  }
}

function lintMindmap(obj: Extract<LearningObject, { type: "mindmap" }>, push: Push): void {
  const hues = new Set<PaletteHue>();
  if (obj.color !== undefined) hues.add(obj.color);
  if (obj.root.children.length === 0) {
    push({
      path: "root",
      rule: "mindmap-empty",
      severity: "error",
      message: "root has no branches",
    });
  }
  walkMindmap(obj.root, (node, depth) => {
    if (node.color !== undefined) hues.add(node.color);
    const path = `node[${node.id}]`;
    if (depth === LINT_LIMITS.mindmapDepth + 1) {
      push({
        path,
        rule: "mindmap-depth",
        message: `deeper than ${LINT_LIMITS.mindmapDepth} levels; flatten or split the map`,
      });
    }
    if (node.children.length > LINT_LIMITS.mindmapChildren) {
      push({
        path,
        rule: "mindmap-width",
        message: `${node.children.length} children (max ${LINT_LIMITS.mindmapChildren}); group them`,
      });
    }
    const words = wordCount(node.label);
    if (words > LINT_LIMITS.mindmapLabelWords) {
      push({
        path,
        rule: "mindmap-label",
        message: `label has ${words} words; use keywords, put prose in note`,
      });
    }
    // Same label under different parents is fine ("Examples"); among siblings it's a duplicate.
    duplicates(node.children, "node", (n) => n.label, push);
  });
  if (hues.size > LINT_LIMITS.mindmapHues) {
    push({
      path: "root",
      rule: "mindmap-hues",
      message: `${hues.size} explicit hues (max ${LINT_LIMITS.mindmapHues}); reuse hues for related nodes`,
    });
  }
}

function lintQuiz(obj: Extract<LearningObject, { type: "quiz" }>, push: Push): void {
  duplicates(obj.questions, "questions", (q) => q.prompt, push);
  for (const q of obj.questions) {
    const path = `questions[${q.id}]`;
    if (q.kind === "short" && typeof q.answer === "string" && leaksAnswer(q.prompt, q.answer)) {
      push({ path, rule: "answer-leak", severity: "error", message: "answer appears in prompt" });
    }
    if (q.options) {
      const norm = q.options.map(normalizeText);
      if (new Set(norm).size !== norm.length) {
        push({ path, rule: "duplicate-option", severity: "error", message: "duplicate options" });
      }
      if (q.kind === "single" && typeof q.answer === "number") {
        const correct = q.options[q.answer];
        if (correct && leaksAnswer(q.prompt, correct)) {
          push({
            path,
            rule: "answer-leak",
            severity: "error",
            message: "correct option in prompt",
          });
        }
      }
    }
  }
}

function lintSheet(obj: Extract<LearningObject, { type: "sheet" }>, push: Push): void {
  for (const s of obj.sections) {
    if (!s.markdown.trim()) {
      push({ path: `sections[${s.id}]`, rule: "empty-section", message: "section has no text" });
    }
  }
}

function lintAnimation(obj: Extract<LearningObject, { type: "animation" }>, push: Push): void {
  duplicates(obj.steps, "steps", (s) => s.title, push);
}

function lintOcclusion(
  obj: Extract<LearningObject, { type: "image_occlusion" }>,
  push: Push,
): void {
  duplicates(obj.masks, "masks", (m) => m.label, push);
  if (obj.masks.length === 0) {
    push({ path: "masks", rule: "no-masks", message: "no masks yet; add one per label" });
  }
  obj.masks.forEach((a, i) => {
    for (const b of obj.masks.slice(i + 1)) {
      if (overlap(a, b) >= 0.5) {
        push({
          path: `masks[${b.id}]`,
          rule: "mask-overlap",
          message: `mostly covers masks[${a.id}]; shrink or remove one`,
        });
      }
    }
  });
}

function lintMath(obj: Extract<LearningObject, { type: "math_generator" }>, push: Push): void {
  duplicates(obj.templates, "templates", (t) => t.text, push);
  for (const t of obj.templates) {
    const path = `templates[${t.id}]`;
    if (placeholders(t.text).length === 0) {
      push({
        path,
        rule: "static-template",
        message: "text has no {var}; the numbers never change",
      });
    }
    const fixed = Object.entries(t.vars).filter(([, r]) => rangeSize(r) < 2);
    if (fixed.length > 0) {
      push({
        path,
        rule: "fixed-var",
        severity: "info",
        message: `${fixed.map(([n]) => n).join(", ")} has a single value; widen the range`,
      });
    }
  }
}

/* ------------------------------------------------------------------ entry */

export function lintObject(obj: LearningObject, opts: LintOptions = {}): LintReport {
  const all: LintFinding[] = [];
  const push: Push = (f) => all.push({ severity: "warn", ...f });
  if (opts.expectSourceRefs && obj.sourceRefs.length === 0) {
    push({
      path: "sourceRefs",
      rule: "missing-source",
      message: "no sourceRefs; link the chunks you used",
    });
  }
  switch (obj.type) {
    case "deck":
      lintDeck(obj, push);
      break;
    case "vocab":
      lintVocab(obj, push);
      break;
    case "mindmap":
      lintMindmap(obj, push);
      break;
    case "quiz":
      lintQuiz(obj, push);
      break;
    case "sheet":
      lintSheet(obj, push);
      break;
    case "animation":
      lintAnimation(obj, push);
      break;
    case "image_occlusion":
      lintOcclusion(obj, push);
      break;
    case "math_generator":
      lintMath(obj, push);
      break;
  }
  const order: Record<LintSeverity, number> = { error: 0, warn: 1, info: 2 };
  all.sort((a, b) => order[a.severity] - order[b.severity]);
  const penalty = all.reduce((sum, f) => sum + PENALTY[f.severity], 0);
  return {
    score: Math.max(0, 100 - penalty),
    total: all.length,
    findings: all.slice(0, opts.limit ?? 5),
  };
}

/** `cards[c3]: back appears in front` lines for tool results. */
export function formatFindings(report: LintReport): string[] {
  return report.findings.map((f) => `${f.path}: ${f.message}`);
}
