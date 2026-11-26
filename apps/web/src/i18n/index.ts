import { en, type MessageKey, type Messages } from "./en";

export type { MessageKey, Messages };

const catalogs: Record<string, Messages> = { en };
let active: Messages = en;

/** Switch the active catalog. Unknown locales fall back to English. */
export function setLocale(locale: string): void {
  active = catalogs[locale] ?? en;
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
