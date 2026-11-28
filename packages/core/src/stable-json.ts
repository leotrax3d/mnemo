/** Keys that come first, in this order. Everything else follows alphabetically. */
const KEY_PRIORITY = [
  "id",
  "type",
  "kind",
  "name",
  "title",
  "label",
  "heading",
  "term",
  "translation",
  "front",
  "back",
  "prompt",
  "options",
  "answer",
];
const rank = new Map(KEY_PRIORITY.map((k, i) => [k, i]));

function compareKeys(a: string, b: string): number {
  const ra = rank.get(a) ?? Infinity;
  const rb = rank.get(b) ?? Infinity;
  if (ra !== rb) return ra - rb;
  return a < b ? -1 : a > b ? 1 : 0;
}

function order(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(order);
  if (value && typeof value === "object") {
    const out: Record<string, unknown> = Object.create(null);
    for (const key of Object.keys(value).sort(compareKeys)) {
      const v = (value as Record<string, unknown>)[key];
      if (v !== undefined) out[key] = order(v);
    }
    return out;
  }
  return value;
}

/**
 * Pretty JSON with a stable, human-friendly key order and a trailing newline, so files diff
 * cleanly under Git/Syncthing and the same object always serializes to the same bytes.
 */
export function toStableJson(value: unknown): string {
  return `${JSON.stringify(order(value), null, 2)}\n`;
}
