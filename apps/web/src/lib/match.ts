/**
 * Tolerant answer matching for typed answers (vocab trainer, short quiz questions).
 * Case, accents, punctuation, extra spaces and a leading article never make an answer wrong;
 * accents and one small typo are reported so the learner sees the exact spelling.
 */

/** Leading articles (and "to" for English infinitives) that may be left out or added. */
const ARTICLES: Record<string, string[]> = {
  en: ["the", "a", "an", "to"],
  de: ["der", "die", "das", "den", "dem", "des", "ein", "eine", "einen", "einem", "einer"],
  fr: ["le", "la", "les", "l'", "un", "une", "des"],
  es: ["el", "la", "los", "las", "un", "una", "unos", "unas"],
  it: ["il", "lo", "la", "i", "gli", "le", "l'", "un", "uno", "una", "un'"],
  pt: ["o", "a", "os", "as", "um", "uma"],
  nl: ["de", "het", "een"],
};

function articlesFor(lang: string | undefined): string[] {
  const base = lang?.toLowerCase().split("-")[0];
  if (base && ARTICLES[base]) return ARTICLES[base];
  return Object.values(ARTICLES).flat();
}

export function stripAccents(s: string): string {
  return s
    .normalize("NFD")
    .replace(/\p{M}+/gu, "")
    .normalize("NFC");
}

/** Lower case, unified apostrophes, no surrounding punctuation, single spaces. */
function basic(s: string): string {
  return s
    .toLowerCase()
    .replace(/[‘’ʼ`´]/g, "'")
    .replace(/\([^)]*\)/g, " ")
    .replace(/[^\p{L}\p{N}' -]+/gu, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function dropArticle(s: string, articles: string[]): string {
  for (const a of articles) {
    if (a.endsWith("'") && s.startsWith(a) && s.length > a.length) return s.slice(a.length).trim();
    if (s.startsWith(`${a} `)) return s.slice(a.length + 1).trim();
  }
  return s;
}

/** Accepted alternatives: "car / automobile", "big; large". */
export function alternatives(expected: string): string[] {
  const parts = expected
    .split(/\s*[/;|]\s*/)
    .map((p) => p.trim())
    .filter(Boolean);
  return parts.length ? parts : [expected.trim()];
}

export function levenshtein(a: string, b: string): number {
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

export type MatchKind = "exact" | "accents" | "typo" | "wrong";

export interface MatchResult {
  correct: boolean;
  kind: MatchKind;
  /** The alternative the answer was compared against (for "Mind the spelling: …"). */
  expected: string;
}

/**
 * Compares a typed answer with the expected text. `lang` picks the article list (any language
 * when missing). Answers of 5+ letters may have one typo.
 */
export function matchAnswer(given: string, expected: string, lang?: string): MatchResult {
  const articles = articlesFor(lang);
  const g = dropArticle(basic(given), articles);
  const alts = alternatives(expected);
  if (!g) return { correct: false, kind: "wrong", expected: alts[0] ?? expected };
  let best: MatchResult = { correct: false, kind: "wrong", expected: alts[0] ?? expected };
  const rank: Record<MatchKind, number> = { exact: 3, accents: 2, typo: 1, wrong: 0 };
  for (const alt of alts) {
    const e = dropArticle(basic(alt), articles);
    let kind: MatchKind = "wrong";
    if (g === e) kind = "exact";
    else if (stripAccents(g) === stripAccents(e)) kind = "accents";
    else if (e.length >= 5 && levenshtein(stripAccents(g), stripAccents(e)) <= 1) kind = "typo";
    if (rank[kind] > rank[best.kind]) best = { correct: kind !== "wrong", kind, expected: alt };
  }
  return best;
}
