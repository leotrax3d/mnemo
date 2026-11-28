import {
  generateInstance,
  type Direction,
  type ImageOcclusion,
  type LearningObject,
  type MathTemplate,
} from "@mnemo/core";
import { t } from "@/i18n";
import { cardSides } from "@/lib/cloze";

/** A face that needs its own UI instead of Markdown prompt/answer. */
export type CustomFace =
  | {
      kind: "occlusion";
      object: Pick<ImageOcclusion, "image" | "mode" | "masks">;
      maskId: string;
    }
  | {
      kind: "math";
      template: Pick<MathTemplate, "unit" | "tolerance" | "decimals">;
      /** The generated instance; answers are computed, never stored or typed by the model. */
      question: string;
      answer: number;
    };

export interface UnitFace {
  /** Small badge: "Basic", "Cloze", "Reverse", "FR → EN". */
  label: string;
  /** Markdown; for custom faces a text version (tutor context, "Missed" row). */
  prompt: string;
  answer: string;
  custom?: CustomFace;
}

/** Units graded by a computed check instead of the learner (math). */
export function isAutoGraded(unit: { face: UnitFace } | undefined): boolean {
  return unit?.face.custom?.kind === "math";
}

const GENDER: Record<string, string> = { m: "m.", f: "f.", n: "n.", c: "c." };

/** Random seed per session, so every review draws fresh numbers. */
function randomSeed(): number {
  return Math.floor(Math.random() * 2 ** 31);
}

/** What a review card shows for one unit (null if the item is gone). */
export function unitFace(
  obj: LearningObject,
  itemId: string,
  direction: Direction,
  seed: number = randomSeed(),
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
  if (obj.type === "image_occlusion") {
    const m = obj.masks.find((x) => x.id === itemId && !x.proposed);
    if (!m) return null;
    return {
      label: t(obj.mode === "hide_all" ? "occlusion.hideAll" : "occlusion.hideOne"),
      prompt: `${obj.title}: ${t("occlusion.whatIsHidden")}`,
      answer: [m.label, m.hint].filter(Boolean).join("\n\n"),
      custom: { kind: "occlusion", object: obj, maskId: m.id },
    };
  }
  if (obj.type === "math_generator") {
    const tpl = obj.templates.find((x) => x.id === itemId);
    if (!tpl) return null;
    try {
      const inst = generateInstance(tpl, seed);
      return {
        label: t("math.label"),
        prompt: inst.question,
        answer: tpl.explanation ?? "",
        custom: { kind: "math", template: tpl, question: inst.question, answer: inst.answer },
      };
    } catch {
      return null;
    }
  }
  return null;
}
