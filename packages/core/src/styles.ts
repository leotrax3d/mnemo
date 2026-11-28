import { z } from "zod";

export const EDGE_LINES = ["solid", "dashed", "dotted"] as const;
export const EDGE_WEIGHTS = ["thin", "regular", "bold"] as const;
export const EDGE_ENDS = ["none", "arrow", "double-arrow", "dot"] as const;
export const EDGE_SHAPES = ["curved", "straight", "elbow"] as const;
export const NODE_SHAPES = ["pill", "rounded", "rectangle", "circle", "diamond", "note"] as const;
export const NODE_FILLS = ["soft", "solid", "outline"] as const;
export const NODE_EMPHASES = ["normal", "highlight"] as const;
export const MAP_LAYOUTS = ["radial", "tree-right", "tree-down", "organic"] as const;
export const VISUAL_THEMES = ["clean", "bold", "sketch", "blueprint"] as const;

/** Lucide names supported in persisted visual styles and the agent's tool schemas. */
export const VISUAL_ICONS = [
  "atom",
  "book-open",
  "brain",
  "calendar",
  "check",
  "circle-help",
  "clock",
  "code",
  "compass",
  "file-text",
  "flask-conical",
  "globe",
  "graduation-cap",
  "heart",
  "history",
  "landmark",
  "languages",
  "lightbulb",
  "link",
  "list",
  "map",
  "message-circle",
  "music",
  "network",
  "pencil",
  "pin",
  "rocket",
  "search",
  "star",
  "target",
  "triangle-alert",
  "zap",
] as const;

export const VisualIconSchema = z.enum(VISUAL_ICONS);
export const VisualThemeSchema = z.enum(VISUAL_THEMES);
export const MapLayoutSchema = z.enum(MAP_LAYOUTS);

/** Overrides are sparse so changing the theme updates any inherited fields. */
export const EdgeStyleSchema = z.strictObject({
  line: z.enum(EDGE_LINES).optional(),
  weight: z.enum(EDGE_WEIGHTS).optional(),
  ends: z.enum(EDGE_ENDS).optional(),
  shape: z.enum(EDGE_SHAPES).optional(),
  animated: z.boolean().optional(),
});

export const NodeStyleSchema = z.strictObject({
  shape: z.enum(NODE_SHAPES).optional(),
  fill: z.enum(NODE_FILLS).optional(),
  emphasis: z.enum(NODE_EMPHASES).optional(),
  icon: VisualIconSchema.optional(),
});

export const ObjectStyleSchema = z.strictObject({
  theme: VisualThemeSchema.optional(),
  layout: MapLayoutSchema.optional(),
  edge: EdgeStyleSchema.optional(),
  node: NodeStyleSchema.optional(),
});

export type VisualIcon = z.infer<typeof VisualIconSchema>;
export type VisualTheme = z.infer<typeof VisualThemeSchema>;
export type MapLayout = z.infer<typeof MapLayoutSchema>;
export type EdgeStyle = z.infer<typeof EdgeStyleSchema>;
export type NodeStyle = z.infer<typeof NodeStyleSchema>;
export type ObjectStyle = z.infer<typeof ObjectStyleSchema>;
export type ResolvedEdgeStyle = Required<EdgeStyle>;
export type ResolvedNodeStyle = Required<Omit<NodeStyle, "icon">> & Pick<NodeStyle, "icon">;

interface ThemePreset {
  edge: Readonly<ResolvedEdgeStyle>;
  node: Readonly<ResolvedNodeStyle>;
  layout: MapLayout;
  canvas: "plain" | "grid";
  stroke: "smooth" | "rough";
}

export interface ResolvedObjectStyle extends ThemePreset {
  theme: VisualTheme;
}

export const DEFAULT_VISUAL_THEME: VisualTheme = "clean";

const CLEAN = {
  edge: { line: "solid", weight: "thin", ends: "none", shape: "curved", animated: false },
  node: { shape: "pill", fill: "soft", emphasis: "normal" },
  layout: "radial",
  canvas: "plain",
  stroke: "smooth",
} as const satisfies ThemePreset;

const PRESETS: Readonly<Record<VisualTheme, ThemePreset>> = {
  clean: CLEAN,
  bold: {
    ...CLEAN,
    edge: { ...CLEAN.edge, weight: "bold" },
    node: { ...CLEAN.node, fill: "solid" },
    layout: "tree-down",
  },
  sketch: {
    ...CLEAN,
    node: { ...CLEAN.node, shape: "rounded" },
    layout: "organic",
    stroke: "rough",
  },
  blueprint: {
    ...CLEAN,
    edge: { ...CLEAN.edge, line: "dashed", shape: "elbow" },
    node: { ...CLEAN.node, shape: "rectangle", fill: "outline" },
    layout: "tree-right",
    canvas: "grid",
  },
};

/** Merge sparse edge overrides with the containing object's resolved edge defaults. */
export function resolveEdgeStyle(
  style: EdgeStyle = {},
  defaults: Readonly<ResolvedEdgeStyle> = CLEAN.edge,
): ResolvedEdgeStyle {
  return {
    line: style.line ?? defaults.line,
    weight: style.weight ?? defaults.weight,
    ends: style.ends ?? defaults.ends,
    shape: style.shape ?? defaults.shape,
    animated: style.animated ?? defaults.animated,
  };
}

/** Merge sparse node overrides with the containing object's resolved node defaults. */
export function resolveNodeStyle(
  style: NodeStyle = {},
  defaults: Readonly<ResolvedNodeStyle> = CLEAN.node,
): ResolvedNodeStyle {
  const icon = style.icon ?? defaults.icon;
  return {
    shape: style.shape ?? defaults.shape,
    fill: style.fill ?? defaults.fill,
    emphasis: style.emphasis ?? defaults.emphasis,
    ...(icon === undefined ? {} : { icon }),
  };
}

/** Resolve theme and then object-wide overrides. Apply per-element overrides when rendering. */
export function resolveObjectStyle(style: ObjectStyle = {}): ResolvedObjectStyle {
  const theme = style.theme ?? DEFAULT_VISUAL_THEME;
  const preset = PRESETS[theme];
  return {
    theme,
    layout: style.layout ?? preset.layout,
    canvas: preset.canvas,
    stroke: preset.stroke,
    edge: resolveEdgeStyle(style.edge, preset.edge),
    node: resolveNodeStyle(style.node, preset.node),
  };
}
