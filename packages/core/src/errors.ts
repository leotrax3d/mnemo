import type { z } from "zod";

/** A fixable input problem. `message` is one line, e.g. `cards[3].front: empty`. */
export class ValidationError extends Error {
  override readonly name = "ValidationError";
}

/** A referenced object, item or workspace does not exist. */
export class NotFoundError extends Error {
  override readonly name = "NotFoundError";
}

/** The request clashes with existing state, e.g. a duplicate ID. */
export class ConflictError extends Error {
  override readonly name = "ConflictError";
}

/** `cards[3].front` style path for a Zod issue path. */
export function formatPath(path: readonly PropertyKey[]): string {
  let out = "";
  for (const seg of path) {
    if (typeof seg === "number") out += `[${seg}]`;
    else out += out ? `.${String(seg)}` : String(seg);
  }
  return out;
}

/** One line: the first issue, plus a count of the rest. */
export function formatZodError(error: z.ZodError, prefix = ""): string {
  const [first] = error.issues;
  if (!first) return "invalid input";
  const path = formatPath([...(prefix ? [prefix] : []), ...first.path]);
  const more = error.issues.length > 1 ? ` (+${error.issues.length - 1} more)` : "";
  return `${path ? `${path}: ` : ""}${first.message}${more}`;
}

/** Parse or throw a ValidationError with a one-line message. */
export function parseOrThrow<T extends z.ZodType>(
  schema: T,
  input: unknown,
  prefix = "",
): z.output<T> {
  const res = schema.safeParse(input);
  if (!res.success) throw new ValidationError(formatZodError(res.error, prefix));
  return res.data;
}
