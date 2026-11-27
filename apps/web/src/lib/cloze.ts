/** Cloze deletions: `{{c1::answer}}` or `{{c1::answer::hint}}`. */
const CLOZE = /\{\{c(\d+)::(.+?)(?:::(.+?))?\}\}/g;

export interface ClozeGap {
  n: number;
  answer: string;
  hint?: string;
}

export function clozeGaps(text: string): ClozeGap[] {
  return [...text.matchAll(CLOZE)].map((m) => ({
    n: Number(m[1]),
    answer: m[2] ?? "",
    ...(m[3] ? { hint: m[3] } : {}),
  }));
}

/** Front side as Markdown: gaps become `[…]` (or `[hint]`). */
export function clozeFront(text: string): string {
  return text.replace(CLOZE, (_m, _n: string, _a: string, hint?: string) =>
    hint ? `[${hint}]` : "[…]",
  );
}

/** Answer side as Markdown: gaps show their answer in bold. */
export function clozeBack(text: string): string {
  return text.replace(CLOZE, (_m, _n: string, answer: string) => `**${answer}**`);
}

/** Card sides for display. Reverse cards swap sides in the `rev` direction. */
export function cardSides(
  card: { kind: "basic" | "reverse" | "cloze"; front: string; back: string },
  direction: "fwd" | "rev" = "fwd",
): { prompt: string; answer: string } {
  if (card.kind === "cloze") {
    const back = clozeBack(card.front);
    return { prompt: clozeFront(card.front), answer: card.back ? `${back}\n\n${card.back}` : back };
  }
  if (card.kind === "reverse" && direction === "rev")
    return { prompt: card.back, answer: card.front };
  return { prompt: card.front, answer: card.back };
}
