import { customAlphabet } from "nanoid";

/** Alphanumeric only: safe in file names, URLs and Markdown on every platform. */
const ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz";
export const ID_LENGTH = 10;

const generate = customAlphabet(ALPHABET, ID_LENGTH);

/** New short ID (nanoid, 10 chars, ~59 bits). */
export function newId(): string {
  return generate();
}

/**
 * Accepted ID shape. Generated IDs are 10 alphanumerics; hand-written ones may also use
 * `_` and `-`. Never `.`, `/` or `\`, so an ID can't escape a directory.
 */
export const ID_PATTERN = /^[A-Za-z0-9_-]{1,40}$/;

export function isId(value: unknown): value is string {
  return typeof value === "string" && ID_PATTERN.test(value);
}

/** Folder-safe slug for workspace directories. Lowercase ASCII, digits and dashes. */
export const SLUG_PATTERN = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/;

export function slugify(name: string): string {
  const slug = name
    .normalize("NFKD")
    .replace(/\p{M}+/gu, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 48)
    .replace(/-+$/g, "");
  return slug || "workspace";
}
