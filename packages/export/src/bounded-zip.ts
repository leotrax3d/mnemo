import { crc32, inflateRawSync } from "node:zlib";
import { ASSET_NAME_PATTERN, isId, ValidationError } from "@mnemo/core";

const MiB = 1024 * 1024;

export const MNEMO_ARCHIVE_LIMITS = {
  archiveBytes: 64 * MiB,
  expandedBytes: 128 * MiB,
  entryBytes: 32 * MiB,
  entries: 1000,
} as const;

export type MnemoArchiveLimits = Record<keyof typeof MNEMO_ARCHIVE_LIMITS, number>;

export function archiveLimits(overrides: Partial<MnemoArchiveLimits> = {}): MnemoArchiveLimits {
  const limits = { ...MNEMO_ARCHIVE_LIMITS, ...overrides };
  for (const key of Object.keys(MNEMO_ARCHIVE_LIMITS) as (keyof MnemoArchiveLimits)[]) {
    if (
      !Number.isSafeInteger(limits[key]) ||
      limits[key] < 1 ||
      limits[key] > MNEMO_ARCHIVE_LIMITS[key]
    ) {
      throw new ValidationError(`Invalid archive limit: ${key}`);
    }
  }
  return limits;
}

/** Names are format-specific so a ZIP path can never become a filesystem path by default. */
export function isArchivePath(name: string): boolean {
  if (name === "manifest.json") return true;
  const [folder, id, file, extra] = name.split("/");
  if (!id || extra !== undefined) return false;
  if (
    (folder === "objects" || folder === "plugin-objects") &&
    file === undefined &&
    id.endsWith(".json")
  )
    return isPortableId(id.slice(0, -5));
  if (folder === "sources" && file !== undefined)
    return (
      isPortableId(id) &&
      ["meta.json", "extracted.md", "chunks.json", "original.bin"].includes(file)
    );
  return (
    folder === "assets" &&
    file === undefined &&
    ASSET_NAME_PATTERN.test(id) &&
    isPortableId(id.split(".")[0] ?? "")
  );
}

export function isPortableId(id: string): boolean {
  return isId(id) && !/^(con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(id);
}

interface Entry {
  name: string;
  method: number;
  crc: number;
  compressed: number;
  size: number;
  offset: number;
  data: number;
}

function failZip(message: string): never {
  throw new ValidationError(`Invalid .mnemo ZIP: ${message}`);
}

/** Supports the single-disk ZIP32 subset emitted by Mnemo. Inspect all ranges before inflating. */
export function readBoundedZip(
  bytes: Uint8Array,
  limits: MnemoArchiveLimits,
): Map<string, Uint8Array> {
  if (bytes.length > limits.archiveBytes) failZip("archive is too large");
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const read = (at: number, size: 2 | 4): number => {
    if (at < 0 || at + size > bytes.length) failZip("truncated header");
    return size === 2 ? view.getUint16(at, true) : view.getUint32(at, true);
  };
  const nameAt = (at: number, count: number) => {
    if (count > 128 || at + count > bytes.length) failZip("invalid entry name");
    const name = bytes.subarray(at, at + count);
    if (name.some((byte) => byte > 127)) failZip("invalid entry name");
    return Buffer.from(name).toString("ascii");
  };

  // .mnemo archives have neither a trailing comment nor trailing arbitrary bytes.
  const end = bytes.length - 22;
  if (read(end, 4) !== 0x06054b50 || read(end + 20, 2) !== 0 || read(end + 4, 4) !== 0)
    failZip("missing single-disk central directory");
  const count = read(end + 10, 2);
  const central = read(end + 16, 4);
  if (
    count < 1 ||
    count > limits.entries ||
    read(end + 8, 2) !== count ||
    central + read(end + 12, 4) !== end
  )
    failZip("invalid central directory");

  const entries: Entry[] = [];
  const names = new Set<string>();
  let directory = central;
  let expanded = 0;
  for (let i = 0; i < count; i++) {
    if (directory + 46 > end || read(directory, 4) !== 0x02014b50)
      failZip("invalid directory entry");
    const flags = read(directory + 8, 2);
    const method = read(directory + 10, 2);
    const crc = read(directory + 16, 4);
    const compressed = read(directory + 20, 4);
    const size = read(directory + 24, 4);
    const nameSize = read(directory + 28, 2);
    const extra = read(directory + 30, 2);
    const comment = read(directory + 32, 2);
    const attributes = read(directory + 38, 4);
    const offset = read(directory + 42, 4);
    const next = directory + 46 + nameSize + extra + comment;
    const mode = (attributes >>> 16) & 0xf000;
    // bit 11 is the UTF-8 flag. Bits 1 and 2 are optional DEFLATE effort hints.
    if (
      next > end ||
      extra !== 0 ||
      comment !== 0 ||
      (flags & ~0x806) !== 0 ||
      (method !== 0 && method !== 8) ||
      read(directory + 34, 2) !== 0 ||
      (attributes & 0x10) !== 0 ||
      (mode !== 0 && mode !== 0x8000)
    )
      failZip("unsupported entry type or compression");
    const name = nameAt(directory + 46, nameSize);
    const folded = name.toLowerCase();
    if (!isArchivePath(name) || names.has(folded)) failZip("unsafe or duplicate entry path");
    names.add(folded);
    expanded += size;
    if (size > limits.entryBytes || expanded > limits.expandedBytes)
      failZip("expanded archive is too large");
    if (
      offset + 30 > central ||
      read(offset, 4) !== 0x04034b50 ||
      read(offset + 6, 2) !== flags ||
      read(offset + 8, 2) !== method ||
      read(offset + 14, 4) !== crc ||
      read(offset + 18, 4) !== compressed ||
      read(offset + 22, 4) !== size ||
      read(offset + 26, 2) !== nameSize ||
      nameAt(offset + 30, nameSize) !== name
    )
      failZip("directory and local headers disagree");
    if (read(offset + 28, 2) !== 0) failZip("unexpected local entry metadata");
    const data = offset + 30 + nameSize;
    if (data + compressed > central || (method === 0 && compressed !== size))
      failZip("invalid entry size");
    entries.push({ name, method, crc, compressed, size, offset, data });
    directory = next;
  }
  if (directory !== end) failZip("unexpected central-directory data");
  let position = 0;
  for (const entry of [...entries].sort((a, b) => a.offset - b.offset)) {
    if (entry.offset !== position) failZip("overlapping or unlisted ZIP bytes");
    position = entry.data + entry.compressed;
  }
  if (position !== central) failZip("unexpected local ZIP data");

  return new Map(
    entries.map(({ name, method, crc, compressed, size, data }) => {
      const input = bytes.subarray(data, data + compressed);
      let decoded: Uint8Array;
      try {
        decoded =
          method === 0
            ? Uint8Array.from(input)
            : inflateRawSync(input, { maxOutputLength: Math.max(size, 1) });
      } catch {
        failZip("entry could not be decompressed within its declared size");
      }
      if (decoded.length !== size || crc32(decoded) !== crc)
        failZip("entry size or checksum mismatch");
      return [name, decoded];
    }),
  );
}
