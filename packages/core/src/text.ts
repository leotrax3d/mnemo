import { cardSides } from "./cloze.js";
import { walkMindmap, type LearningObject } from "./schemas.js";

/** Plain searchable text of an object's content (not its title). Used for the FTS index. */
export function objectText(obj: LearningObject): string {
  const parts: (string | undefined)[] = [obj.tags.join(" ")];
  switch (obj.type) {
    case "deck":
      for (const c of obj.cards) parts.push(c.front, c.back, c.hint, c.extra);
      break;
    case "vocab":
      for (const e of obj.entries) parts.push(e.term, e.translation, e.example, e.notes);
      break;
    case "mindmap":
      walkMindmap(obj.root, (n) => parts.push(n.label, n.note));
      break;
    case "sheet":
      for (const s of obj.sections) parts.push(s.heading, s.markdown);
      break;
    case "quiz":
      for (const q of obj.questions) {
        parts.push(q.prompt, ...(q.options ?? []), q.explanation);
        if (typeof q.answer === "string") parts.push(q.answer);
      }
      break;
    case "animation":
      for (const s of obj.steps) parts.push(s.title, s.text);
      break;
  }
  return parts.filter((p): p is string => Boolean(p)).join("\n");
}

/**
 * Both sides of one review unit as Markdown (cloze gaps hidden on the prompt, shown on the
 * answer). Null when the item or side doesn't exist.
 */
export function unitText(
  obj: LearningObject,
  itemId: string,
  direction: "fwd" | "rev",
): { prompt: string; answer: string; hint?: string; extra?: string } | null {
  if (obj.type === "deck") {
    const card = obj.cards.find((c) => c.id === itemId);
    if (!card) return null;
    return {
      ...cardSides(card, direction),
      ...(card.hint ? { hint: card.hint } : {}),
      ...(card.extra ? { extra: card.extra } : {}),
    };
  }
  if (obj.type === "vocab") {
    const e = obj.entries.find((x) => x.id === itemId);
    if (!e) return null;
    const term = e.gender ? `${e.term} (${e.gender})` : e.term;
    const extra = [e.example, e.notes].filter(Boolean).join("\n");
    const sides =
      direction === "fwd"
        ? { prompt: `${term} [${obj.langFrom} → ${obj.langTo}]`, answer: e.translation }
        : { prompt: `${e.translation} [${obj.langTo} → ${obj.langFrom}]`, answer: term };
    return { ...sides, ...(extra ? { extra } : {}) };
  }
  return null;
}
