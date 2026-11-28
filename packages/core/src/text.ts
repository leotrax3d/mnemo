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
    case "image_occlusion":
      parts.push(obj.image.alt);
      for (const m of obj.masks) parts.push(m.label, m.hint);
      break;
    case "math_generator":
      for (const t of obj.templates) parts.push(t.text, t.unit, t.explanation);
      break;
  }
  return parts.filter((p): p is string => Boolean(p)).join("\n");
}

/** Searchable text per item (card, entry, node, section, question, step, mask, template). */
export function itemTexts(obj: LearningObject): { id: string; text: string }[] {
  const join = (...parts: (string | undefined)[]) => parts.filter(Boolean).join("\n");
  switch (obj.type) {
    case "deck":
      return obj.cards.map((c) => ({ id: c.id, text: join(c.front, c.back, c.hint, c.extra) }));
    case "vocab":
      return obj.entries.map((e) => ({
        id: e.id,
        text: join(e.term, e.translation, e.example, e.notes),
      }));
    case "mindmap": {
      const out: { id: string; text: string }[] = [];
      walkMindmap(obj.root, (n) => out.push({ id: n.id, text: join(n.label, n.note) }));
      return out;
    }
    case "sheet":
      return obj.sections.map((s) => ({ id: s.id, text: join(s.heading, s.markdown) }));
    case "quiz":
      return obj.questions.map((q) => ({
        id: q.id,
        text: join(q.prompt, ...(q.options ?? []), q.explanation),
      }));
    case "animation":
      return obj.steps.map((s) => ({ id: s.id, text: join(s.title, s.text) }));
    case "image_occlusion":
      return obj.masks.map((m) => ({ id: m.id, text: join(m.label, m.hint) }));
    case "math_generator":
      return obj.templates.map((t) => ({ id: t.id, text: join(t.text, t.explanation) }));
  }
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
  if (obj.type === "image_occlusion") {
    const m = obj.masks.find((x) => x.id === itemId);
    if (!m) return null;
    const others = obj.masks.filter((x) => x.id !== m.id && !x.proposed).map((x) => x.label);
    return {
      prompt: `Image "${obj.title}"${obj.image.alt ? ` (${obj.image.alt})` : ""}: which label is hidden${others.length ? `? Other labels: ${others.slice(0, 12).join(", ")}` : "?"}`,
      answer: m.label,
      ...(m.hint ? { hint: m.hint } : {}),
    };
  }
  if (obj.type === "math_generator") {
    const t = obj.templates.find((x) => x.id === itemId);
    if (!t) return null;
    return {
      prompt: t.text,
      answer: `${t.answer}${t.unit ? ` (${t.unit})` : ""}`,
      ...(t.explanation ? { extra: t.explanation } : {}),
    };
  }
  return null;
}
