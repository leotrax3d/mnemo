import { afterEach, describe, expect, it } from "vitest";
import { interpolate, setLocale, t } from "./index";

describe("t", () => {
  afterEach(() => setLocale("en"));

  it("returns the English string", () => {
    expect(t("nav.chat")).toBe("Chat");
  });

  it("falls back to English for unknown locales", () => {
    setLocale("xx");
    expect(t("nav.review")).toBe("Review");
  });
});

describe("interpolate", () => {
  it("replaces known placeholders", () => {
    expect(interpolate("Study {n} due", { n: 9 })).toBe("Study 9 due");
  });

  it("leaves unknown placeholders intact", () => {
    expect(interpolate("{a} and {b}", { a: "x" })).toBe("x and {b}");
  });

  it("ignores prototype keys", () => {
    expect(interpolate("{toString}", {})).toBe("{toString}");
  });
});
