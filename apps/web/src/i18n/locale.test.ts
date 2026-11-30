import { afterEach, describe, expect, it } from "vitest";
import { detectBrowserLocale, getLocale, resolveLocale, setLocale, t } from "./index";

describe("locale selection", () => {
  afterEach(() => setLocale("en"));

  it("picks the first supported browser language", () => {
    expect(detectBrowserLocale(["fr-FR", "de-AT", "en"])).toBe("de");
    expect(detectBrowserLocale(["DE"])).toBe("de");
  });

  it("falls back to English when nothing matches or the list is empty", () => {
    expect(detectBrowserLocale(["fr", "ja-JP"])).toBe("en");
    expect(detectBrowserLocale([])).toBe("en");
  });

  it("an explicit preference beats the browser", () => {
    expect(resolveLocale("en", ["de-DE"])).toBe("en");
    expect(resolveLocale("de", ["en-US"])).toBe("de");
    expect(resolveLocale("system", ["de-DE"])).toBe("de");
  });

  it("switches the active catalog and keeps placeholders working", () => {
    setLocale("de");
    expect(getLocale()).toBe("de");
    expect(t("nav.review")).toBe("Wiederholen");
    expect(t("deck.study", { n: 3 })).toBe("3 Fällige lernen");
    setLocale("xx");
    expect(getLocale()).toBe("en");
  });
});
