/** The semantic hues that may be persisted on objects and their visual elements. */
export const PALETTE_HUES = [
  "red",
  "orange",
  "amber",
  "lime",
  "green",
  "teal",
  "cyan",
  "blue",
  "indigo",
  "violet",
  "pink",
  "slate",
] as const;

export type PaletteHue = (typeof PALETTE_HUES)[number];
export type PaletteMode = "light" | "dark";
export type PaletteToken = "fill" | "fillStrong" | "border" | "text" | "ink";

type HueColors = Record<PaletteToken, `#${string}`>;

/**
 * A quiet tint, a stronger tint, a supporting border, and two accessible foregrounds.
 * Text is tuned for both fills. Ink is tuned for lines and icons against the canvas.
 */
export const PALETTE = {
  red: {
    light: {
      fill: "#fef2f2",
      fillStrong: "#fecaca",
      border: "#fca5a5",
      text: "#7f1d1d",
      ink: "#b91c1c",
    },
    dark: {
      fill: "#2b1518",
      fillStrong: "#4c1b20",
      border: "#991b1b",
      text: "#fecaca",
      ink: "#f87171",
    },
  },
  orange: {
    light: {
      fill: "#fff7ed",
      fillStrong: "#fed7aa",
      border: "#fdba74",
      text: "#7c2d12",
      ink: "#c2410c",
    },
    dark: {
      fill: "#2b1b12",
      fillStrong: "#4b2514",
      border: "#9a3412",
      text: "#fed7aa",
      ink: "#fb923c",
    },
  },
  amber: {
    light: {
      fill: "#fffbeb",
      fillStrong: "#fde68a",
      border: "#fcd34d",
      text: "#78350f",
      ink: "#a16207",
    },
    dark: {
      fill: "#292012",
      fillStrong: "#442e12",
      border: "#92400e",
      text: "#fde68a",
      ink: "#fbbf24",
    },
  },
  lime: {
    light: {
      fill: "#f7fee7",
      fillStrong: "#d9f99d",
      border: "#bef264",
      text: "#365314",
      ink: "#4d7c0f",
    },
    dark: {
      fill: "#1d2514",
      fillStrong: "#303e15",
      border: "#3f6212",
      text: "#d9f99d",
      ink: "#a3e635",
    },
  },
  green: {
    light: {
      fill: "#f0fdf4",
      fillStrong: "#bbf7d0",
      border: "#86efac",
      text: "#14532d",
      ink: "#15803d",
    },
    dark: {
      fill: "#14271d",
      fillStrong: "#183b29",
      border: "#166534",
      text: "#bbf7d0",
      ink: "#4ade80",
    },
  },
  teal: {
    light: {
      fill: "#f0fdfa",
      fillStrong: "#99f6e4",
      border: "#5eead4",
      text: "#134e4a",
      ink: "#0f766e",
    },
    dark: {
      fill: "#112725",
      fillStrong: "#153d36",
      border: "#115e59",
      text: "#99f6e4",
      ink: "#2dd4bf",
    },
  },
  cyan: {
    light: {
      fill: "#ecfeff",
      fillStrong: "#a5f3fc",
      border: "#67e8f9",
      text: "#164e63",
      ink: "#0e7490",
    },
    dark: {
      fill: "#11262e",
      fillStrong: "#153747",
      border: "#155e75",
      text: "#a5f3fc",
      ink: "#22d3ee",
    },
  },
  blue: {
    light: {
      fill: "#eff6ff",
      fillStrong: "#bfdbfe",
      border: "#93c5fd",
      text: "#1e3a8a",
      ink: "#1d4ed8",
    },
    dark: {
      fill: "#16223a",
      fillStrong: "#1d3152",
      border: "#1e40af",
      text: "#bfdbfe",
      ink: "#60a5fa",
    },
  },
  indigo: {
    light: {
      fill: "#eef2ff",
      fillStrong: "#c7d2fe",
      border: "#a5b4fc",
      text: "#312e81",
      ink: "#4338ca",
    },
    dark: {
      fill: "#1c2039",
      fillStrong: "#2b2c56",
      border: "#3730a3",
      text: "#c7d2fe",
      ink: "#818cf8",
    },
  },
  violet: {
    light: {
      fill: "#f5f3ff",
      fillStrong: "#ddd6fe",
      border: "#c4b5fd",
      text: "#4c1d95",
      ink: "#6d28d9",
    },
    dark: {
      fill: "#231a35",
      fillStrong: "#362452",
      border: "#5b21b6",
      text: "#ddd6fe",
      ink: "#a78bfa",
    },
  },
  pink: {
    light: {
      fill: "#fdf2f8",
      fillStrong: "#fbcfe8",
      border: "#f9a8d4",
      text: "#831843",
      ink: "#be185d",
    },
    dark: {
      fill: "#2a1927",
      fillStrong: "#432039",
      border: "#9d174d",
      text: "#fbcfe8",
      ink: "#f472b6",
    },
  },
  slate: {
    light: {
      fill: "#f8fafc",
      fillStrong: "#e2e8f0",
      border: "#cbd5e1",
      text: "#334155",
      ink: "#475569",
    },
    dark: {
      fill: "#1c232d",
      fillStrong: "#2b3747",
      border: "#475569",
      text: "#e2e8f0",
      ink: "#94a3b8",
    },
  },
} as const satisfies Record<PaletteHue, Record<PaletteMode, HueColors>>;

const TOKEN_SUFFIX = {
  fill: "fill",
  fillStrong: "fill-strong",
  border: "border",
  text: "text",
  ink: "ink",
} as const satisfies Record<PaletteToken, string>;

/** Theme-aware CSS custom property name for a palette token. */
export function paletteProperty(hue: PaletteHue, token: PaletteToken) {
  return `--c-${hue}-${TOKEN_SUFFIX[token]}` as const;
}

/** Use for a hue selected at runtime, where Tailwind cannot scan a literal utility. */
export function paletteVariable(hue: PaletteHue, token: PaletteToken) {
  return `var(${paletteProperty(hue, token)})` as const;
}

const tokens = Object.keys(TOKEN_SUFFIX) as PaletteToken[];

/** CSS declarations consumed by the web build. Color values are defined only in PALETTE. */
export function paletteStylesheet(): string {
  const declarations = PALETTE_HUES.flatMap((hue) =>
    tokens.map((token) => ({
      name: paletteProperty(hue, token),
      light: PALETTE[hue].light[token],
      dark: PALETTE[hue].dark[token],
    })),
  );

  return [
    "/* Generated from packages/core/src/palette.ts. Regenerate with:",
    "   node --experimental-strip-types apps/web/scripts/generate-palette.mjs */",
    ":root {",
    ...declarations.map(({ name, light }) => `  ${name}: ${light};`),
    "}",
    "",
    ".dark {",
    ...declarations.map(({ name, dark }) => `  ${name}: ${dark};`),
    "}",
    "",
    "@theme inline {",
    ...declarations.map(({ name }) => `  --color-${name.slice(2)}: var(${name});`),
    "}",
    "",
  ].join("\n");
}
