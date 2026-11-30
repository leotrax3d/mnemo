import { createHash } from "node:crypto";
import { ConflictError, ValidationError, toStableJson, type PluginObject } from "@mnemo/core";
import type { MnemoArchivePluginObject } from "@mnemo/export";

export interface PluginArchiveChoice {
  id: string;
  revision: string | null;
  action?: "duplicate" | "skip" | "replace" | undefined;
}
export type PluginLookup = (id: string) => PluginObject | undefined;

const sha256 = (bytes: Uint8Array | string) => createHash("sha256").update(bytes).digest("hex");

/** Content identity of plugin data. Plugin objects have no timestamps or review state. */
export const pluginRevision = ({ id, type, title, data }: PluginObject) =>
  sha256(toStableJson({ id, type, title, data }));

function duplicateId(subjectId: string, object: MnemoArchivePluginObject): string {
  const hex = sha256(toStableJson([subjectId, object]));
  // Stable RFC 9562 version 8 UUID derived from the archived content and destination.
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-8${hex.slice(13, 16)}-8${hex.slice(17, 20)}-${hex.slice(20, 32)}`;
}

/** Preview row for an archived plugin object, without running plugin code. */
export function pluginPreviewRow(object: MnemoArchivePluginObject, lookup: PluginLookup) {
  const { id, title, type, version } = object;
  const existing = lookup(id);
  const revision = existing ? pluginRevision(existing) : null;
  return {
    id,
    title,
    type,
    version,
    revision,
    status: !existing
      ? ("new" as const)
      : revision === pluginRevision(object)
        ? ("identical" as const)
        : ("conflict" as const),
    ...(existing ? { existing: { id: existing.id, title: existing.title, type } } : {}),
  };
}

/** Plugin objects support Duplicate or Skip. Replace would discard data Mnemo can't diff. */
export function planPluginImport(
  subjectId: string,
  object: MnemoArchivePluginObject,
  choice: PluginArchiveChoice,
  lookup: PluginLookup,
) {
  if (choice.action === "replace")
    throw new ValidationError("Plugin objects support Duplicate or Skip when there is a conflict");
  if (choice.action && choice.revision === null)
    throw new ValidationError("Choose an action for an existing object conflict");
  if (choice.action === "skip") return { id: object.id, status: "skipped" } as const;

  const existing = lookup(object.id);
  if (choice.action === "duplicate") {
    const id = duplicateId(subjectId, object);
    const previousCopy = lookup(id);
    if (previousCopy) {
      if (pluginRevision(previousCopy) === pluginRevision({ ...object, id }))
        return { id, status: "identical" } as const;
      throw new ConflictError("The previously imported copy has changed");
    }
    if (
      !existing ||
      pluginRevision(existing) !== choice.revision ||
      pluginRevision(existing) === pluginRevision(object)
    )
      throw new ConflictError("The object changed. Preview the archive again.");
    return { id, status: "duplicated" } as const;
  }
  if (existing && pluginRevision(existing) === pluginRevision(object))
    return { id: existing.id, status: "identical" } as const;
  if (existing || choice.revision !== null)
    throw new ConflictError("Preview the archive and choose Duplicate or Skip for the conflict");
  return { id: object.id, status: "created" } as const;
}
