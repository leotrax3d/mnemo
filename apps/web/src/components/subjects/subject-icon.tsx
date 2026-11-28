import { paletteVariable, type WorkspaceColor } from "@mnemo/core";
import { BookOpen } from "lucide-react";
import { workspaceHue } from "@/lib/objects";
import { SUBJECT_ICONS } from "./icon-options";

export function SubjectIcon({ color, icon }: { color: WorkspaceColor; icon: string }) {
  const Icon = SUBJECT_ICONS.find(({ id }) => id === icon)?.icon ?? BookOpen;
  const hue = workspaceHue(color);
  return (
    <span
      aria-hidden
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-md"
      style={{
        backgroundColor: paletteVariable(hue, "fillStrong"),
        color: paletteVariable(hue, "text"),
      }}
    >
      <Icon className="size-3.5" />
    </span>
  );
}
