import type { ObjectType } from "@mnemo/core";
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

/** Workspace color name → dot class (full class names so Tailwind keeps them). */
export const WORKSPACE_DOT: Record<string, string> = {
  zinc: "bg-zinc-400",
  red: "bg-red-500",
  orange: "bg-orange-500",
  amber: "bg-amber-500",
  emerald: "bg-emerald-500",
  teal: "bg-teal-500",
  sky: "bg-sky-500",
  blue: "bg-blue-500",
  violet: "bg-violet-500",
  pink: "bg-pink-500",
};

/** "Deck · 24 cards" */
export function objectMeta(type: ObjectType, count: number): string {
  const [one, many] = ITEM_LABEL[type];
  return `${typeLabel(type)} · ${count} ${t(count === 1 ? one : many)}`;
}
