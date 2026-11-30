import { useSyncExternalStore } from "react";
import { de } from "./de";
import { en, type MessageKey, type Messages } from "./en";

export type { MessageKey, Messages };

/** UI languages with a full catalog. Add a sibling file and register it here. */
export const LOCALES = ["en", "de"] as const;
export type Locale = (typeof LOCALES)[number];
/** A stored preference: "system" follows the browser, then falls back to English. */
export type LocalePreference = "system" | Locale;

export const catalogs: Record<Locale, Messages> = { en, de };
const STORAGE_KEY = "mnemo.locale";

let active: Messages = en;
let currentLocale: Locale = "en";
const listeners = new Set<() => void>();

function isLocale(value: string): value is Locale {
  return (LOCALES as readonly string[]).includes(value);
}

/** Switch the active catalog. Unknown locales fall back to English. */
export function setLocale(locale: string): void {
  currentLocale = isLocale(locale) ? locale : "en";
  active = catalogs[currentLocale];
  if (typeof document !== "undefined") document.documentElement.lang = currentLocale;
  for (const listener of listeners) listener();
}

export function getLocale(): Locale {
  return currentLocale;
}

/** First supported language in the browser's preference list, else English. */
export function detectBrowserLocale(languages: readonly string[]): Locale {
  for (const tag of languages) {
    const base = tag.toLowerCase().split("-")[0] ?? "";
    if (isLocale(base)) return base;
  }
  return "en";
}

export function resolveLocale(pref: LocalePreference, languages: readonly string[]): Locale {
  return pref === "system" ? detectBrowserLocale(languages) : pref;
}

export function getLocalePreference(): LocalePreference {
  try {
    const stored = localStorage.getItem(STORAGE_KEY);
    if (stored && isLocale(stored)) return stored;
  } catch {
    /* storage unavailable */
  }
  return "system";
}

function browserLanguages(): readonly string[] {
  if (typeof navigator === "undefined") return [];
  return navigator.languages.length > 0 ? navigator.languages : [navigator.language];
}

/** Persist the preference locally and apply it immediately. */
export function setLocalePreference(pref: LocalePreference): void {
  try {
    if (pref === "system") localStorage.removeItem(STORAGE_KEY);
    else localStorage.setItem(STORAGE_KEY, pref);
  } catch {
    /* storage unavailable */
  }
  setLocale(resolveLocale(pref, browserLanguages()));
}

/** Apply the stored preference. Call once before the first render. */
export function initLocale(): void {
  setLocale(resolveLocale(getLocalePreference(), browserLanguages()));
}

function subscribe(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

/** Subscribe a component to language changes (re-renders when the locale switches). */
export function useLocale(): Locale {
  return useSyncExternalStore(subscribe, getLocale, () => "en");
}

/** Replace `{name}` placeholders with `vars.name`. Unknown placeholders stay as-is. */
export function interpolate(template: string, vars: Record<string, string | number>): string {
  return template.replace(/\{(\w+)\}/g, (match, name: string) =>
    Object.hasOwn(vars, name) ? String(vars[name]) : match,
  );
}

/** Translate a key in the active locale. */
export function t(key: MessageKey, vars?: Record<string, string | number>): string {
  const template = active[key] ?? en[key];
  return vars ? interpolate(template, vars) : template;
}
