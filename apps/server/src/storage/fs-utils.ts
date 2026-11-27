import { randomBytes } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** Thrown when a computed path would leave its root directory. */
export class PathTraversalError extends Error {
  override readonly name = "PathTraversalError";
}

/**
 * Joins `segments` under `root` and guarantees the result stays inside `root`.
 * Rejects absolute segments, `..` escapes and NUL bytes.
 */
export function safeJoin(root: string, ...segments: string[]): string {
  const base = path.resolve(root);
  for (const seg of segments) {
    if (seg.includes("\0") || path.isAbsolute(seg)) {
      throw new PathTraversalError(`invalid path segment "${seg}"`);
    }
  }
  const target = path.resolve(base, ...segments);
  const rel = path.relative(base, target);
  if (rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel))) return target;
  throw new PathTraversalError(`path escapes its root: "${segments.join("/")}"`);
}

/** True when `child` is `root` or inside it. */
export function isInside(root: string, child: string): boolean {
  const rel = path.relative(path.resolve(root), path.resolve(child));
  return rel === "" || (!rel.startsWith("..") && !path.isAbsolute(rel));
}

const sleepBuffer = new Int32Array(new SharedArrayBuffer(4));
function sleepSync(ms: number): void {
  Atomics.wait(sleepBuffer, 0, 0, ms);
}

/** Windows may briefly lock a file (antivirus, indexer, watcher); retry those errors. */
const RETRYABLE = new Set(["EPERM", "EACCES", "EBUSY"]);

/**
 * Writes `data` to a temp file in the same directory, fsyncs it, then renames it over `file`.
 * Readers (and sync tools) only ever see the old or the new full content.
 */
export function writeFileAtomic(file: string, data: string | Uint8Array): void {
  const dir = path.dirname(file);
  fs.mkdirSync(dir, { recursive: true });
  const tmp = path.join(dir, `.${path.basename(file)}.${randomBytes(4).toString("hex")}.tmp`);
  const fd = fs.openSync(tmp, "w");
  try {
    if (typeof data === "string") fs.writeFileSync(fd, data, "utf8");
    else fs.writeFileSync(fd, data);
    fs.fsyncSync(fd);
  } finally {
    fs.closeSync(fd);
  }
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(tmp, file);
      return;
    } catch (err) {
      const code = (err as NodeJS.ErrnoException).code ?? "";
      if (attempt < 8 && RETRYABLE.has(code)) {
        sleepSync(15 * (attempt + 1));
        continue;
      }
      fs.rmSync(tmp, { force: true });
      throw err;
    }
  }
}

export function isTempFile(file: string): boolean {
  return file.endsWith(".tmp");
}

/** Reads a file, or returns null when it doesn't exist. */
export function readFileOrNull(file: string): string | null {
  try {
    return fs.readFileSync(file, "utf8");
  } catch (err) {
    if ((err as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw err;
  }
}
