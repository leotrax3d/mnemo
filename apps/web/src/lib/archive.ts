import type { ObjectType } from "@mnemo/core";
import { ApiError, authHeaders, onUnauthorized } from "./api";
import { t } from "@/i18n";

const ARCHIVE_TYPE = "application/vnd.mnemo+zip";
const IMPORT_TYPE = "application/vnd.mnemo-import";
export const MAX_ARCHIVE_BYTES = 64 * 1024 * 1024;
const MAX_IMPORT_HEADER_BYTES = 256 * 1024;

export type ArchiveAction = "duplicate" | "replace" | "skip";
export interface ArchivePreviewRow {
  id: string;
  title: string;
  type: ObjectType;
  status: "new" | "identical" | "conflict";
  revision: string | null;
  existing?: { id: string; title: string; type: ObjectType };
}
/** A plugin record in a mixed subject archive. Plugin rows support Duplicate or Skip only. */
export interface PluginArchivePreviewRow {
  id: string;
  title: string;
  type: string;
  version: string;
  status: ArchivePreviewRow["status"];
  revision: string | null;
  existing?: { id: string; title: string; type: string };
  plugin: true;
}
export interface ArchivePreview {
  archiveDigest: string;
  canApply: boolean;
  sourceMaterialAvailable?: boolean;
  manifest: {
    title: string;
    sourceMaterialIncluded: boolean;
    omittedAssets: string[];
    citations: { objectId: string; title: string; page?: number }[];
  };
  objects: ArchivePreviewRow[];
  pluginObjects?: PluginArchivePreviewRow[];
}
export interface ArchiveResult {
  objects: {
    sourceId: string;
    id: string;
    status: "created" | "duplicated" | "replaced" | "skipped" | "identical";
  }[];
}

export function subjectArchivePath(subjectId: string): string {
  return `/subjects/${encodeURIComponent(subjectId)}/archive.mnemo`;
}

/** Existing exportBase may use the compatibility workspace route or the subject route. */
export function objectArchivePath(exportBase: string): string | undefined {
  const match =
    /^\/api\/(?:subjects|workspaces)\/([A-Za-z0-9_-]{1,40})\/objects\/([A-Za-z0-9_-]{1,40})\/export$/.exec(
      exportBase,
    );
  if (match) return `/subjects/${match[1]}/objects/${match[2]}/archive.mnemo`;
}

export function canReplaceArchiveRow(row: ArchivePreviewRow): boolean {
  return row.existing?.type === row.type && row.existing?.id === row.id;
}

export function archiveImportEnvelope(
  zip: Blob,
  preview: ArchivePreview,
  actions: ReadonlyMap<string, ArchiveAction>,
  withSources = false,
): Blob {
  const choices = [...preview.objects, ...(preview.pluginObjects ?? [])].map(
    ({ id, revision, status }) =>
      status === "conflict" ? { id, revision, action: actions.get(id) } : { id, revision },
  );
  const header = new TextEncoder().encode(
    JSON.stringify({
      archiveDigest: preview.archiveDigest,
      choices,
      ...(withSources ? { includeSourceMaterial: true } : {}),
    }),
  );
  if (header.byteLength > MAX_IMPORT_HEADER_BYTES) throw new Error(t("archive.invalidHeader"));
  const length = new ArrayBuffer(4);
  new DataView(length).setUint32(0, header.byteLength, false);
  return new Blob([length, header, zip], { type: IMPORT_TYPE });
}

async function request(
  path: string,
  method: "GET" | "POST",
  body?: BodyInit,
  type?: string,
): Promise<Response> {
  let response: Response;
  try {
    response = await fetch(`/api${path}`, {
      method,
      headers: { ...authHeaders(method), ...(type ? { "content-type": type } : {}) },
      ...(body ? { body } : {}),
    });
  } catch {
    throw new ApiError(0, t("archive.unreachable"));
  }
  if (!response.ok) {
    onUnauthorized(response.status);
    const result = (await response.json().catch(() => null)) as { error?: unknown } | null;
    const message =
      typeof result?.error === "string"
        ? result.error
        : t("archive.requestFailed", { status: response.status });
    throw new ApiError(response.status, message);
  }
  return response;
}

const importPath = (subject: string) => `/subjects/${encodeURIComponent(subject)}/archive`;

export async function previewArchive(
  subject: string,
  file: File,
  withSources = false,
): Promise<ArchivePreview> {
  if (!file.size || file.size > MAX_ARCHIVE_BYTES) throw new Error(t("archive.fileSize"));
  const query = withSources ? "?includeSourceMaterial=true" : "";
  const response = await request(
    `${importPath(subject)}/preview${query}`,
    "POST",
    file,
    ARCHIVE_TYPE,
  );
  return (await response.json()) as ArchivePreview;
}

export async function importArchive(
  subject: string,
  file: File,
  preview: ArchivePreview,
  actions: ReadonlyMap<string, ArchiveAction>,
  withSources = false,
): Promise<ArchiveResult> {
  const envelope = archiveImportEnvelope(file, preview, actions, withSources);
  const response = await request(`${importPath(subject)}/import`, "POST", envelope, IMPORT_TYPE);
  return (await response.json()) as ArchiveResult;
}

/** Plugin data is opaque to Mnemo, so every plugin archive request carries explicit consent. */
export function pluginObjectArchivePath(subjectId: string, plugin: string, id: string): string {
  return `/subjects/${encodeURIComponent(subjectId)}/plugins/${encodeURIComponent(plugin)}/objects/${encodeURIComponent(id)}/archive.mnemo`;
}

interface PluginPreviewResponse {
  archiveDigest: string;
  objects: (Omit<ArchivePreviewRow, "type" | "existing"> & {
    type: string;
    version: string;
    existing?: { id: string; title: string; type: string };
  })[];
}

/** Maps the single-object plugin preview onto the shared preview shape. */
export function normalizePluginPreview(response: PluginPreviewResponse): ArchivePreview {
  const rows = response.objects.map(({ existing, version: _version, ...row }) => ({
    ...row,
    type: row.type as ObjectType,
    ...(existing ? { existing: { ...existing, type: existing.type as ObjectType } } : {}),
  }));
  return {
    archiveDigest: response.archiveDigest,
    canApply: true,
    manifest: {
      title: rows[0]?.title ?? "",
      sourceMaterialIncluded: true,
      omittedAssets: [],
      citations: [],
    },
    objects: rows,
  };
}

const pluginImportPath = (subject: string) =>
  `/subjects/${encodeURIComponent(subject)}/plugin-archive`;

export async function previewPluginArchive(subject: string, file: File): Promise<ArchivePreview> {
  if (!file.size || file.size > MAX_ARCHIVE_BYTES) throw new Error(t("archive.fileSize"));
  const response = await request(
    `${pluginImportPath(subject)}/preview?includeSourceMaterial=true`,
    "POST",
    file,
    ARCHIVE_TYPE,
  );
  return normalizePluginPreview((await response.json()) as PluginPreviewResponse);
}

export async function importPluginArchive(
  subject: string,
  file: File,
  preview: ArchivePreview,
  actions: ReadonlyMap<string, ArchiveAction>,
): Promise<ArchiveResult> {
  const envelope = archiveImportEnvelope(file, preview, actions, true);
  const response = await request(
    `${pluginImportPath(subject)}/import`,
    "POST",
    envelope,
    IMPORT_TYPE,
  );
  return (await response.json()) as ArchiveResult;
}

export async function downloadArchive(
  target: string,
  title: string,
  withSources: boolean,
  withPlugins = false,
): Promise<void> {
  const response = withSources
    ? await request(
        target,
        "POST",
        JSON.stringify({
          includeSourceMaterial: true,
          ...(withPlugins ? { includePluginData: true } : {}),
        }),
        "application/json",
      )
    : await request(target, "GET");
  const url = URL.createObjectURL(await response.blob());
  const anchor = document.createElement("a");
  const filename =
    title
      .replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ")
      .trim()
      .slice(0, 100) || "Mnemo";
  anchor.download = filename + ".mnemo";
  anchor.href = url;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1_000);
}
