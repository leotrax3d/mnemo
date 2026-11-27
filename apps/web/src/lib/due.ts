import type { UnitState } from "@mnemo/core";

export type DueInfo = { kind: "new" } | { kind: "due" } | { kind: "later"; days: number };

/** Earliest due unit of an item (a reverse card has two). Units never reviewed count as new. */
export function dueInfo(
  states: readonly UnitState[] | undefined,
  itemId: string,
  now: Date = new Date(),
): DueInfo {
  const mine = states?.filter((s) => s.itemId === itemId) ?? [];
  if (!mine.length) return { kind: "new" };
  const next = Math.min(...mine.map((s) => Date.parse(s.due)));
  if (next <= now.getTime()) return { kind: "due" };
  return { kind: "later", days: Math.max(1, Math.round((next - now.getTime()) / 86_400_000)) };
}

/** Units due now and never-reviewed units among the given ones. */
export function countDue(
  states: readonly UnitState[] | undefined,
  units: readonly { itemId: string; direction: string }[],
  now: Date = new Date(),
): { due: number; fresh: number } {
  const byKey = new Map((states ?? []).map((s) => [`${s.itemId}:${s.direction}`, s]));
  let due = 0;
  let fresh = 0;
  for (const u of units) {
    const s = byKey.get(`${u.itemId}:${u.direction}`);
    if (!s) fresh++;
    else if (Date.parse(s.due) <= now.getTime()) due++;
  }
  return { due, fresh };
}

/** Days until due as "Due now", "Tomorrow", "In 3 days", "In 2 weeks". */
export function dueLabelParts(info: DueInfo): { key: "new" | "now" | "later"; value?: string } {
  if (info.kind === "new") return { key: "new" };
  if (info.kind === "due") return { key: "now" };
  const fmt = new Intl.RelativeTimeFormat("en", { numeric: "auto" });
  const d = info.days;
  const text =
    d < 7
      ? fmt.format(d, "day")
      : d < 30
        ? fmt.format(Math.round(d / 7), "week")
        : d < 365
          ? fmt.format(Math.round(d / 30), "month")
          : fmt.format(Math.round(d / 365), "year");
  return { key: "later", value: text.charAt(0).toUpperCase() + text.slice(1) };
}
