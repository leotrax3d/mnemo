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
  const choices = preview.objects.map(({ id, revision, status }) =>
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

export async function downloadArchive(
  target: string,
  title: string,
  withSources: boolean,
): Promise<void> {
  const response = withSources
    ? await request(
        target,
        "POST",
        JSON.stringify({ includeSourceMaterial: true }),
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
