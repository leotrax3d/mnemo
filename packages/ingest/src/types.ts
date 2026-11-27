/** Shared extractor types. */

export type Progress = (p: { stage: string; done?: number; total?: number }) => void;

export interface TranscribeResult {
  markdown: string;
  engine: "vision" | "tesseract";
  usage?: { input: number; output: number } | undefined;
}

/**
 * Turns an image (a scanned page, a board photo) into Markdown. The server binds it to a
 * vision-capable provider with Tesseract as fallback.
 */
export type Transcriber = (image: ImageInput) => Promise<TranscribeResult>;

export interface ImageInput {
  data: Uint8Array;
  mediaType: "image/png" | "image/jpeg";
  /** PDF page number, for scans. */
  page?: number;
}

/** Result of an extractor: Markdown ready for the chunker. */
export interface Extracted {
  title?: string | undefined;
  markdown: string;
  pages?: number | undefined;
  url?: string | undefined;
  ocr?: { page: number; engine: TranscribeResult["engine"] }[] | undefined;
  usage?: { input: number; output: number } | undefined;
  warnings: string[];
}
