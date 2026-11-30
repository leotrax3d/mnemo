/** Heatmap shade 0-3 (DESIGN.md: 4 zinc shades). 0 = no reviews; the rest split by the max. */
export function heatLevel(reviews: number, max: number): 0 | 1 | 2 | 3 {
  if (reviews <= 0 || max <= 0) return 0;
  const r = reviews / max;
  return r <= 1 / 3 ? 1 : r <= 2 / 3 ? 2 : 3;
}

/**
 * Days as week columns (oldest first), Monday on top. The first column is padded with nulls
 * before the oldest day; the last column ends with today and may be shorter.
 */
export function heatColumns<T extends { day: string }>(days: T[]): (T | null)[][] {
  if (!days.length) return [];
  const first = days[0] as T;
  const lead = (weekday(first.day) + 6) % 7; // Monday = 0
  const cells: (T | null)[] = [...Array<null>(lead).fill(null), ...days];
  const cols: (T | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) cols.push(cells.slice(i, i + 7));
  return cols;
}

/** 0 = Sunday … 6 = Saturday for a YYYY-MM-DD day (calendar date, no time zone shifts). */
export function weekday(day: string): number {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  return new Date(Date.UTC(y, m - 1, d)).getUTCDay();
}

/** "Mon", "Tue" … for a YYYY-MM-DD day. */
export function weekdayShort(day: string, locale = "en"): string {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { weekday: "short", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** "27 Nov 2026" for a YYYY-MM-DD day. */
export function dayLabel(day: string, locale = "en"): string {
  const [y = 1970, m = 1, d = 1] = day.split("-").map(Number);
  return new Intl.DateTimeFormat(locale, { dateStyle: "medium", timeZone: "UTC" }).format(
    new Date(Date.UTC(y, m - 1, d)),
  );
}

/** Readable learning-mode name: "@mnemo/sentence_builder" becomes "sentence builder". */
export function pluginLabel(name: string): string {
  return (name.split("/").at(-1) ?? name).replace(/[_-]+/g, " ");
}
