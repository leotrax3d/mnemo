import {
  Atom,
  BookOpen,
  Calculator,
  Code,
  FlaskConical,
  Globe,
  GraduationCap,
  Languages,
  Landmark,
  Music,
  Palette,
  Sprout,
  type LucideIcon,
} from "lucide-react";
import type { MessageKey } from "@/i18n";

export const SUBJECT_ICONS: readonly { id: string; label: MessageKey; icon: LucideIcon }[] = [
  { id: "book-open", label: "subjects.icons.book", icon: BookOpen },
  { id: "atom", label: "subjects.icons.physics", icon: Atom },
  { id: "calculator", label: "subjects.icons.math", icon: Calculator },
  { id: "code", label: "subjects.icons.programming", icon: Code },
  { id: "flask-conical", label: "subjects.icons.chemistry", icon: FlaskConical },
  { id: "globe", label: "subjects.icons.geography", icon: Globe },
  { id: "graduation-cap", label: "subjects.icons.education", icon: GraduationCap },
  { id: "languages", label: "subjects.icons.languages", icon: Languages },
  { id: "landmark", label: "subjects.icons.history", icon: Landmark },
  { id: "music", label: "subjects.icons.music", icon: Music },
  { id: "palette", label: "subjects.icons.art", icon: Palette },
  { id: "sprout", label: "subjects.icons.biology", icon: Sprout },
];
