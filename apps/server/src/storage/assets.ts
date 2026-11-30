import {
  ASSET_NAME_PATTERN,
  ConflictError,
  NotFoundError,
  ValidationError,
  newId,
} from "@mnemo/core";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { equalMaterial, installArchiveAsset, managedArchiveDir } from "./archive-material-files.js";
import { safeJoin, writeFileAtomic } from "./fs-utils.js";
import type { SourceStore } from "./sources.js";
import type { Store } from "./store.js";

export const ASSETS_DIR = "assets";
/** Images for image occlusion. Big photos are fine; the UI scales them. */
export const MAX_ASSET_BYTES = 15 * 1024 * 1024;

export const ASSET_TYPES = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  webp: "image/webp",
  gif: "image/gif",
} as const;
type Ext = keyof typeof ASSET_TYPES;
const OMITTED_ARCHIVE_ASSET = /^missing-[a-f0-9]{32}\./;

export function omittedArchiveAsset(name: string): string {
  if (OMITTED_ARCHIVE_ASSET.test(name)) return name;
  const digest = createHash("sha256").update(name).digest("hex").slice(0, 32);
  return "missing-" + digest + path.extname(name);
}

/** Detects the image type from magic bytes; the file name is never trusted for this. */
export function sniffImage(bytes: Uint8Array): Ext | null {
  const b = (i: number) => bytes[i] ?? -1;
  if (b(0) === 0x89 && b(1) === 0x50 && b(2) === 0x4e && b(3) === 0x47) return "png";
  if (b(0) === 0xff && b(1) === 0xd8 && b(2) === 0xff) return "jpg";
  if (b(0) === 0x47 && b(1) === 0x49 && b(2) === 0x46 && b(3) === 0x38) return "gif";
  if (
    b(0) === 0x52 &&
    b(1) === 0x49 &&
    b(2) === 0x46 &&
    b(3) === 0x46 &&
    b(8) === 0x57 &&
    b(9) === 0x45 &&
    b(10) === 0x42 &&
    b(11) === 0x50
  )
    return "webp";
  return null;
}

/** Pixel size from a PNG/GIF/JPEG header (null when unknown; the UI then measures). */
export function imageSize(bytes: Uint8Array, ext: Ext): { width: number; height: number } | null {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  try {
    if (ext === "png") return { width: v.getUint32(16), height: v.getUint32(20) };
    if (ext === "gif") return { width: v.getUint16(6, true), height: v.getUint16(8, true) };
    if (ext === "jpg" || ext === "jpeg") {
      let i = 2;
      while (i + 9 < bytes.length) {
        if (bytes[i] !== 0xff) return null;
        const marker = bytes[i + 1] ?? 0;
        const len = v.getUint16(i + 2);
        // SOF0-SOF15 except DHT (c4), JPG (c8), DAC (cc)
        if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
          return { height: v.getUint16(i + 5), width: v.getUint16(i + 7) };
        }
        i += 2 + len;
      }
    }
  } catch {
    return null;
  }
  return null;
}

export interface AssetInfo {
  asset: string;
  width?: number;
  height?: number;
}

/** Workspace images (`workspaces/<slug>/assets/<id>.<ext>`), referenced by image occlusions. */
export class AssetStore {
  readonly #store: Store;
  readonly #sources: SourceStore;

  constructor(store: Store, sources: SourceStore) {
    this.#store = store;
    this.#sources = sources;
  }

  #dir(wsId: string): string {
    return safeJoin(this.#store.workspaceDir(wsId), ASSETS_DIR);
  }

  /** Absolute path of an existing asset; throws for bad names or missing files. */
  path(wsId: string, name: string): string {
    if (!ASSET_NAME_PATTERN.test(name)) throw new ValidationError(`asset: invalid name "${name}"`);
    const file = safeJoin(this.#dir(wsId), name);
    if (OMITTED_ARCHIVE_ASSET.test(name) || !fs.existsSync(file))
      throw new NotFoundError(`asset "${name}" not found`);
    return file;
  }

  contentType(name: string): string {
    const ext = path.extname(name).slice(1).toLowerCase() as Ext;
    return ASSET_TYPES[ext] ?? "application/octet-stream";
  }

  prepareArchiveAsset(wsId: string, bytes: Uint8Array, originalName: string) {
    const ext = sniffImage(bytes);
    if (
      !ext ||
      bytes.byteLength > MAX_ASSET_BYTES ||
      !ASSET_NAME_PATTERN.test(originalName) ||
      this.contentType(originalName) !== ASSET_TYPES[ext]
    )
      throw new ValidationError("Archive image has an invalid type or size");
    const name = "imp-" + createHash("sha256").update(bytes).digest("hex").slice(0, 32) + "." + ext;
    const root = managedArchiveDir(
      this.#store.workspacesDir,
      path.basename(this.#store.workspaceDir(wsId)),
      false,
    );
    const dir = managedArchiveDir(root, ASSETS_DIR, false);
    const file = safeJoin(dir, name);
    if (fs.lstatSync(file, { throwIfNoEntry: false }) && !equalMaterial(file, bytes))
      throw new ConflictError("Imported image collides with an existing file");
    return {
      name,
      write: () => installArchiveAsset(managedArchiveDir(root, ASSETS_DIR, true), name, bytes),
    };
  }

  save(wsId: string, bytes: Uint8Array): AssetInfo {
    if (bytes.byteLength > MAX_ASSET_BYTES) throw new ValidationError("file: over 15 MB");
    const ext = sniffImage(bytes);
    if (!ext) throw new ValidationError("file: not a PNG, JPEG, WebP or GIF image");
    const name = `${newId()}.${ext}`;
    const dir = this.#dir(wsId);
    fs.mkdirSync(dir, { recursive: true });
    writeFileAtomic(safeJoin(dir, name), bytes);
    const size = imageSize(bytes, ext);
    return { asset: name, ...(size ?? {}) };
  }

  /** Copies the original image of an ingested source (a photo or screenshot) into assets. */
  fromSource(wsId: string, sourceId: string): AssetInfo {
    const file = this.#sources.originalPath(wsId, sourceId);
    if (!file) throw new ValidationError(`sourceId: source "${sourceId}" has no original file`);
    const bytes = new Uint8Array(fs.readFileSync(file));
    if (!sniffImage(bytes))
      throw new ValidationError(`sourceId: source "${sourceId}" is not an image`);
    return this.save(wsId, bytes);
  }
}
