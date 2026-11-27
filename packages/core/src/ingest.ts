/**
 * Ingest jobs: a dropped file, pasted URL or long text becomes a source (or, for Anki / Notion
 * imports, learning objects). Jobs run server-side; progress arrives as `ingest.job` events.
 */
import { z } from "zod";
import type { ObjectType } from "./object-types.js";
import { IdSchema } from "./schemas.js";
import type { SourceSummary } from "./sources.js";

/** Largest upload the server accepts (bytes). */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024;

export const INGEST_JOB_KINDS = [
  "pdf",
  "image",
  "web",
  "youtube",
  "text",
  "markdown",
  "html",
  "docx",
  "anki",
  "notion",
] as const;
export type IngestJobKind = (typeof INGEST_JOB_KINDS)[number];

export const UploadQuery = z.strictObject({
  name: z.string().trim().min(1, "empty").max(255, "over 255 chars"),
  /** Chat session that started it, so the chat can show the job. */
  sessionId: IdSchema.optional(),
});

export const IngestUrlBody = z.strictObject({
  url: z
    .url()
    .max(2000)
    .refine((u) => /^https?:\/\//i.test(u), "only http(s) URLs"),
  sessionId: IdSchema.optional(),
});

export const IngestTextBody = z.strictObject({
  title: z.string().trim().min(1, "empty").max(300).optional(),
  text: z.string().min(1, "empty").max(2_000_000, "over 2,000,000 chars"),
  sessionId: IdSchema.optional(),
});

export type IngestStatus = "queued" | "running" | "done" | "error";

export interface IngestObjectRef {
  id: string;
  type: ObjectType;
  title: string;
  count: number;
}

export interface IngestJobDto {
  id: string;
  workspaceId: string;
  sessionId?: string;
  /** File name or URL. */
  name: string;
  kind: IngestJobKind;
  status: IngestStatus;
  /** Short human-readable step, e.g. "Reading page 3 of 20". */
  stage: string;
  progress?: { done: number; total: number };
  sources: SourceSummary[];
  objects: IngestObjectRef[];
  warnings: string[];
  error?: string;
  /** Tokens spent on vision transcription (scanned pages, images), when a model was used. */
  usage?: { input: number; output: number };
  createdAt: string;
  finishedAt?: string;
}

export interface IngestJobEvent {
  kind: "ingest.job";
  workspaceId: string;
  job: IngestJobDto;
}

/** Picks the job kind from a file name (extension). Null for unsupported files. */
export function ingestKindFromName(name: string): IngestJobKind | null {
  const ext = /\.([a-z0-9]+)$/i.exec(name)?.[1]?.toLowerCase() ?? "";
  switch (ext) {
    case "pdf":
      return "pdf";
    case "png":
    case "jpg":
    case "jpeg":
    case "webp":
    case "gif":
    case "bmp":
      return "image";
    case "md":
    case "markdown":
      return "markdown";
    case "txt":
      return "text";
    case "html":
    case "htm":
      return "html";
    case "docx":
      return "docx";
    case "apkg":
    case "colpkg":
      return "anki";
    case "zip":
    case "csv":
      return "notion";
    default:
      return null;
  }
}

export const SUPPORTED_UPLOADS =
  ".pdf,.png,.jpg,.jpeg,.webp,.gif,.bmp,.md,.markdown,.txt,.html,.htm,.docx,.apkg,.colpkg,.zip,.csv";
