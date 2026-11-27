import {
  MAX_UPLOAD_BYTES,
  ingestKindFromName,
  type IngestJobDto,
  type IngestJobKind,
} from "@mnemo/core";
import { t } from "@/i18n";
import { ApiError, api, authHeaders, onUnauthorized } from "@/lib/api";

/** Pasted text longer than this becomes a text source instead of landing in the message box. */
export const LONG_PASTE = 4000;

export type PasteKind = { kind: "url"; url: string } | { kind: "long-text" } | null;

/** What a paste should do: a lone link is ingested, a very long text becomes a source. */
export function classifyPaste(text: string): PasteKind {
  const s = text.trim();
  if (/^https?:\/\/\S+$/i.test(s) && s.length <= 2000) {
    try {
      return { kind: "url", url: new URL(s).toString() };
    } catch {
      return null;
    }
  }
  return s.length > LONG_PASTE ? { kind: "long-text" } : null;
}

/** Why a file can't be uploaded, or null. */
export function rejectFile(file: { name: string; size: number }): string | null {
  if (!ingestKindFromName(file.name)) return t("ingest.unsupported", { name: file.name });
  if (file.size > MAX_UPLOAD_BYTES) return t("ingest.tooLarge", { name: file.name });
  if (file.size === 0) return t("ingest.empty", { name: file.name });
  return null;
}

export async function uploadFile(
  wsId: string,
  file: File,
  sessionId?: string | null,
): Promise<IngestJobDto> {
  const q = new URLSearchParams({ name: file.name, ...(sessionId ? { sessionId } : {}) });
  let res: Response;
  try {
    res = await fetch(`/api/workspaces/${wsId}/ingest/upload?${q.toString()}`, {
      method: "POST",
      headers: { ...authHeaders("POST"), "content-type": "application/octet-stream" },
      body: file,
    });
  } catch {
    throw new ApiError(0, "Mnemo server is not reachable");
  }
  const data = (await res.json().catch(() => null)) as
    (IngestJobDto & { error?: undefined }) | { error?: string } | null;
  if (!res.ok) {
    onUnauthorized(res.status);
    throw new ApiError(res.status, data?.error ?? `HTTP ${res.status}`);
  }
  return data as IngestJobDto;
}

export function ingestUrl(wsId: string, url: string, sessionId?: string | null) {
  return api<IngestJobDto>("POST", `/workspaces/${wsId}/ingest/url`, {
    url,
    ...(sessionId ? { sessionId } : {}),
  });
}

export function ingestText(wsId: string, text: string, sessionId?: string | null) {
  return api<IngestJobDto>("POST", `/workspaces/${wsId}/ingest/text`, {
    text,
    ...(sessionId ? { sessionId } : {}),
  });
}

export function cancelJob(wsId: string, id: string) {
  return api<IngestJobDto>("POST", `/workspaces/${wsId}/ingest/${id}/cancel`);
}

export function isActive(job: IngestJobDto): boolean {
  return job.status === "queued" || job.status === "running";
}

/** 0-100 while a step with a known total runs, else null (indeterminate). */
export function jobPercent(job: IngestJobDto): number | null {
  if (!isActive(job) || !job.progress || job.progress.total <= 0) return null;
  return Math.round((Math.min(job.progress.done, job.progress.total) / job.progress.total) * 100);
}

const KIND_LABEL: Record<IngestJobKind, Parameters<typeof t>[0]> = {
  pdf: "ingest.kind.pdf",
  image: "ingest.kind.image",
  web: "ingest.kind.web",
  youtube: "ingest.kind.youtube",
  text: "ingest.kind.text",
  markdown: "ingest.kind.text",
  html: "ingest.kind.html",
  docx: "ingest.kind.docx",
  anki: "ingest.kind.anki",
  notion: "ingest.kind.notion",
};

/** Display title: the source's title once known, else the file name or URL. */
export function jobTitle(job: IngestJobDto): string {
  if (job.sources.length === 1 && job.objects.length === 0)
    return job.sources[0]?.title ?? job.name;
  return job.name;
}

/** The quiet second line: progress while running, the result when done. */
export function jobMeta(job: IngestJobDto): string {
  if (job.status === "queued") return t("ingest.queued");
  if (job.status === "running") return job.stage;
  if (job.status === "error") return job.error ?? t("ingest.failed");
  const kind = t(KIND_LABEL[job.kind]);
  const parts: string[] = [kind];
  if (job.sources.length === 1) {
    const s = job.sources[0];
    if (s?.pages) parts.push(t("ingest.pages", { n: String(s.pages) }));
    parts.push(t("ingest.chunks", { n: String(s?.chunks ?? 0) }));
  } else if (job.sources.length > 1)
    parts.push(t("ingest.sources", { n: String(job.sources.length) }));
  const cards = job.objects.reduce((n, o) => n + o.count, 0);
  if (job.objects.length === 1)
    parts.push(cards === 1 ? t("ingest.card") : t("ingest.cards", { n: String(cards) }));
  else if (job.objects.length > 1)
    parts.push(t("ingest.decks", { n: String(job.objects.length), cards: String(cards) }));
  return parts.join(" · ");
}

/** Source ids of finished jobs, in attach order: what a message sends along. */
export function readySources(jobs: (IngestJobDto | undefined)[]): string[] {
  return [
    ...new Set(jobs.flatMap((j) => (j && j.status === "done" ? j.sources.map((s) => s.id) : []))),
  ].slice(0, 10);
}
