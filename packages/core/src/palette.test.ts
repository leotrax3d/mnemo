import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  PALETTE,
  PALETTE_HUES,
  paletteStylesheet,
  paletteVariable,
  type PaletteMode,
} from "./palette";

const stylesheetDir = new URL("../../../apps/web/src/", import.meta.url);

function luminance(color: string): number {
  const channel = (offset: number) => {
    const value = Number.parseInt(color.slice(offset, offset + 2), 16) / 255;
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(1) + 0.7152 * channel(3) + 0.0722 * channel(5);
}

function contrast(a: number, b: number): number {
  return (Math.max(a, b) + 0.05) / (Math.min(a, b) + 0.05);
}

function canvasLuminance(mode: PaletteMode): number {
  // Parse the app canvas so its next theme update is tested against the same ink colors.
  const source = readFileSync(new URL("index.css", stylesheetDir), "utf8");
  const selector = mode === "dark" ? ".dark" : ":root";
  const background = source
    .split(`${selector} {`)[1]
    ?.split("}")[0]
    ?.match(/--background:\s*oklch\(([\d.]+) ([\d.]+) ([\d.]+)\)/);
  if (!background) throw new Error(`Missing OKLCH canvas background for ${mode}`);

  // Convert OKLCH to the LMS values used by OKLab, then directly to XYZ's Y channel.
  const lightness = Number(background[1]);
  const chroma = Number(background[2]);
  const hue = (Number(background[3]) * Math.PI) / 180;
  const a = chroma * Math.cos(hue);
  const b = chroma * Math.sin(hue);
  const l = (lightness + 0.3963377774 * a + 0.2158037573 * b) ** 3;
  const m = (lightness - 0.1055613458 * a - 0.0638541728 * b) ** 3;
  const s = (lightness - 0.0894841775 * a - 1.291485548 * b) ** 3;
  return -0.0405757452 * l + 1.1122868033 * m - 0.0717110581 * s;
}

describe("semantic palette", () => {
  for (const mode of ["light", "dark"] as const) {
    const canvas = canvasLuminance(mode);
    it.each(PALETTE_HUES)(`maintains ${mode} contrast for %s`, (hue) => {
      const { text, fill, fillStrong, ink } = PALETTE[hue][mode];
      expect(contrast(luminance(text), luminance(fill))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(luminance(text), luminance(fillStrong))).toBeGreaterThanOrEqual(4.5);
      expect(contrast(luminance(ink), canvas)).toBeGreaterThanOrEqual(3);
    });
  }

  it("keeps the checked-in CSS and runtime property names synchronized", () => {
    const css = readFileSync(new URL("palette.css", stylesheetDir), "utf8").replaceAll(
      "\r\n",
      "\n",
    );
    expect(css).toBe(paletteStylesheet());
    expect(css).toContain(`--color-c-blue-fill-strong: ${paletteVariable("blue", "fillStrong")};`);
  });
});
