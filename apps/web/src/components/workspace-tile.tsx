import { paletteVariable, type WorkspaceColor } from "@mnemo/core";
import { BookOpen } from "lucide-react";

/** Legacy workspace color names share the nearest semantic hue. */
export function WorkspaceTile({ color }: { color: WorkspaceColor }) {
  const hue =
    color === "zinc" ? "slate" : color === "emerald" ? "green" : color === "sky" ? "cyan" : color;
  return (
    <span
      aria-hidden
      className="inline-flex size-6 shrink-0 items-center justify-center rounded-md"
      style={{
        backgroundColor: paletteVariable(hue, "fillStrong"),
        color: paletteVariable(hue, "text"),
      }}
    >
      <BookOpen className="size-3.5 text-current" />
    </span>
  );
}
