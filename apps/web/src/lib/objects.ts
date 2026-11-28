import type { ObjectType, PaletteHue, WorkspaceColor } from "@mnemo/core";
import {
  Calculator,
  Clapperboard,
  Copy,
  FileText,
  ImageIcon,
  Languages,
  ListChecks,
  Network,
  type LucideIcon,
} from "lucide-react";
import { t, type MessageKey } from "@/i18n";

export const OBJECT_ICONS: Record<ObjectType, LucideIcon> = {
  deck: Copy,
  vocab: Languages,
  mindmap: Network,
  sheet: FileText,
  quiz: ListChecks,
  animation: Clapperboard,
  image_occlusion: ImageIcon,
  math_generator: Calculator,
};

const TYPE_LABEL: Record<ObjectType, MessageKey> = {
  deck: "object.deck",
  vocab: "object.vocab",
  mindmap: "object.mindmap",
  sheet: "object.sheet",
  quiz: "object.quiz",
  animation: "object.animation",
  image_occlusion: "object.image_occlusion",
  math_generator: "object.math_generator",
};

const ITEM_LABEL: Record<ObjectType, [MessageKey, MessageKey]> = {
  deck: ["items.card", "items.cards"],
  vocab: ["items.entry", "items.entries"],
  mindmap: ["items.node", "items.nodes"],
  sheet: ["items.section", "items.sections"],
  quiz: ["items.question", "items.questions"],
  animation: ["items.step", "items.steps"],
  image_occlusion: ["items.mask", "items.masks"],
  math_generator: ["items.template", "items.templates"],
};

export function typeLabel(type: ObjectType): string {
  return t(TYPE_LABEL[type]);
}

/** "Deck · 24 cards" */
export function objectMeta(type: ObjectType, count: number): string {
  const [one, many] = ITEM_LABEL[type];
  return `${typeLabel(type)} · ${count} ${t(count === 1 ? one : many)}`;
}

/** Map workspace colors written before the visual palette was introduced. */
export function workspaceHue(color: WorkspaceColor): PaletteHue {
  return color === "zinc"
    ? "slate"
    : color === "emerald"
      ? "green"
      : color === "sky"
        ? "cyan"
        : color;
}
