import { ConflictError } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { safeJoin, writeFileAtomic } from "./fs-utils.js";

function isAlreadyExists(error: unknown): boolean {
  return (error as NodeJS.ErrnoException).code === "EEXIST";
}

/** Explicitly reject links within a managed directory, including non-leaf parents. */
export function managedArchiveDir(parent: string, name: string, create: boolean): string {
  if (!fs.lstatSync(parent, { throwIfNoEntry: false })?.isDirectory())
    throw new ConflictError("Archive destination is not a managed directory");
  const directory = safeJoin(parent, name);
  if (create) {
    try {
      fs.mkdirSync(directory);
    } catch (error) {
      if (!isAlreadyExists(error)) throw error;
    }
  }
  const existing = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (existing && !existing.isDirectory())
    throw new ConflictError("Archive destination is not a managed directory");
  return directory;
}

export function equalMaterial(file: string, content: Uint8Array): boolean {
  const info = fs.lstatSync(file, { throwIfNoEntry: false });
  if (!info?.isFile() || info.size !== content.byteLength) return false;
  const handle = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0));
  try {
    const current = fs.fstatSync(handle);
    if (!current.isFile() || current.size !== content.byteLength) return false;
    const buffer = Buffer.alloc(content.byteLength);
    const read = fs.readSync(handle, buffer, 0, buffer.length, 0);
    return (
      read === buffer.length &&
      buffer.equals(content) &&
      fs.fstatSync(handle).size === content.byteLength
    );
  } finally {
    fs.closeSync(handle);
  }
}

/** Publish a complete asset atomically without replacing an existing directory entry. */
export function installArchiveAsset(directory: string, name: string, content: Uint8Array): void {
  const destination = safeJoin(directory, name);
  if (equalMaterial(destination, content)) return;
  const staging = fs.mkdtempSync(path.join(directory, ".archive-asset-"));
  const temporary = safeJoin(staging, "image");
  try {
    writeFileAtomic(temporary, content);
    try {
      fs.linkSync(temporary, destination);
    } catch (error) {
      if (!isAlreadyExists(error)) throw error;
      if (!equalMaterial(destination, content))
        throw new ConflictError("Imported image collides with an existing file");
    }
  } finally {
    fs.rmSync(temporary, { force: true });
    fs.rmdirSync(staging);
  }
}

/** A source becomes visible only when its whole staged directory is installed. */
export function installArchiveSource(
  directory: string,
  id: string,
  files: ReadonlyMap<string, Uint8Array>,
): void {
  const destination = safeJoin(directory, id);
  if (sourceAlreadyInstalled(destination, files)) return;
  const staging = fs.mkdtempSync(path.join(directory, ".archive-source-"));
  try {
    for (const [name, content] of files) writeFileAtomic(safeJoin(staging, name), content);
    if (sourceAlreadyInstalled(destination, files)) return;
    try {
      fs.renameSync(staging, destination);
    } catch (error) {
      if (!sourceAlreadyInstalled(destination, files)) throw error;
    }
  } finally {
    // All files and the temporary root were created exclusively by this operation.
    for (const name of files.keys()) fs.rmSync(safeJoin(staging, name), { force: true });
    if (fs.existsSync(staging)) fs.rmdirSync(staging);
  }
}

export function sourceAlreadyInstalled(
  directory: string,
  files: ReadonlyMap<string, Uint8Array>,
): boolean {
  const info = fs.lstatSync(directory, { throwIfNoEntry: false });
  if (!info) return false;
  if (
    info.isDirectory() &&
    [...files].every(([name, content]) => equalMaterial(safeJoin(directory, name), content))
  )
    return true;
  throw new ConflictError("Imported source collides with existing material");
}
