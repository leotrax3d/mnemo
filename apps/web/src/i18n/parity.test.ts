import { describe, expect, it } from "vitest";
import { catalogs, LOCALES } from "./index";

const PLACEHOLDER = /\{(\w+)\}/g;

function placeholders(text: string): string {
  return [...text.matchAll(PLACEHOLDER)]
    .map((m) => m[1])
    .sort()
    .join(",");
}

/**
 * Every language must define exactly the keys of English with the same {placeholders}.
 * When another agent adds a key to en.ts, this test lists what to translate.
 */
describe("i18n parity", () => {
  const base = catalogs.en as Record<string, string>;
  const baseKeys = Object.keys(base);

  for (const locale of LOCALES.filter((l) => l !== "en")) {
    const other = catalogs[locale] as Record<string, string>;

    it(`${locale}: has every English key`, () => {
      const missing = baseKeys.filter((k) => !(k in other));
      expect(missing, `Missing in ${locale}.ts:\n  ${missing.join("\n  ")}`).toEqual([]);
    });

    it(`${locale}: has no keys English lacks`, () => {
      const extra = Object.keys(other).filter((k) => !(k in base));
      expect(
        extra,
        `Only in ${locale}.ts (remove or add to en.ts):\n  ${extra.join("\n  ")}`,
      ).toEqual([]);
    });

    it(`${locale}: has no empty strings`, () => {
      const empty = Object.entries(other)
        .filter(([, v]) => v.trim() === "")
        .map(([k]) => k);
      expect(empty, `Empty in ${locale}.ts:\n  ${empty.join("\n  ")}`).toEqual([]);
    });

    it(`${locale}: placeholders match English`, () => {
      const bad = baseKeys
        .filter((k) => k in other && placeholders(base[k] ?? "") !== placeholders(other[k] ?? ""))
        .map(
          (k) =>
            `${k}: en {${placeholders(base[k] ?? "")}} vs ${locale} {${placeholders(other[k] ?? "")}}`,
        );
      expect(bad, `Placeholder mismatch:\n  ${bad.join("\n  ")}`).toEqual([]);
    });
  }
});
