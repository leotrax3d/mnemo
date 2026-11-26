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
