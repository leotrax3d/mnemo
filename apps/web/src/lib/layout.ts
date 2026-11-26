export type LayoutMode = "phone" | "tablet" | "desktop";

/** DESIGN.md breakpoints: phone < 768 px, tablet 768-1023 px, desktop >= 1024 px. */
export const BREAKPOINTS = { tablet: 768, desktop: 1024 } as const;

export function layoutForWidth(width: number): LayoutMode {
  if (width >= BREAKPOINTS.desktop) return "desktop";
  if (width >= BREAKPOINTS.tablet) return "tablet";
  return "phone";
}
