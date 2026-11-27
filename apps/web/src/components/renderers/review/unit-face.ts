import type { Direction, LearningObject } from "@mnemo/core";
import { t } from "@/i18n";
import { cardSides } from "@/lib/cloze";

export interface UnitFace {
  /** Small badge: "Basic", "Cloze", "Reverse", "FR → EN". */
  label: string;
  prompt: string;
  answer: string;
}

const GENDER: Record<string, string> = { m: "m.", f: "f.", n: "n.", c: "c." };

/** What a review card shows for one unit of a deck or vocab object (null if the item is gone). */
export function unitFace(
  obj: LearningObject,
  itemId: string,
  direction: Direction,
): UnitFace | null {
  if (obj.type === "deck") {
    const card = obj.cards.find((c) => c.id === itemId);
    if (!card) return null;
    return { label: t(`card.${card.kind}`), ...cardSides(card, direction) };
  }
  if (obj.type === "vocab") {
    const e = obj.entries.find((x) => x.id === itemId);
    if (!e) return null;
    const term = e.gender ? `${e.term} *${GENDER[e.gender] ?? e.gender}*` : e.term;
    const from = obj.langFrom.toUpperCase();
    const to = obj.langTo.toUpperCase();
    const extra = [e.example && `> ${e.example}`, e.notes].filter(Boolean).join("\n\n");
    return direction === "fwd"
      ? {
          label: `${from} → ${to}`,
          prompt: term,
          answer: [e.translation, extra].filter(Boolean).join("\n\n"),
        }
      : {
          label: `${to} → ${from}`,
          prompt: e.translation,
          answer: [term, extra].filter(Boolean).join("\n\n"),
        };
  }
  return null;
}
