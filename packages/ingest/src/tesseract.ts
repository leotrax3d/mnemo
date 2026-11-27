/**
 * Offline OCR fallback (Tesseract.js, WebAssembly). Language data ships with the npm packages
 * `@tesseract.js-data/eng` and `/deu` and is handed to the worker as bytes, so nothing is
 * downloaded at runtime and no cache files are written. One worker is created lazily and reused.
 */
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import type { Worker } from "tesseract.js";
import type { TranscribeResult } from "./types.js";

const require = createRequire(import.meta.url);

export const OCR_LANGS = ["eng", "deu"] as const;

let workerPromise: Promise<Worker> | null = null;

/**
 * The two languages ship in separate packages, but the worker reads all of them from one local
 * `langPath`, so the files are copied once into a shared folder under the OS temp dir.
 * (Passing the bytes directly is broken in tesseract.js 7: init joins the data as names.)
 */
function langDir(): { dir: string; langs: string[] } {
  const dir = path.join(os.tmpdir(), "mnemo-tessdata-4.0.0_best_int");
  fs.mkdirSync(dir, { recursive: true });
  const langs: string[] = [];
  for (const code of OCR_LANGS) {
    const target = path.join(dir, `${code}.traineddata.gz`);
    try {
      if (!fs.existsSync(target)) {
        const pkg = path.dirname(require.resolve(`@tesseract.js-data/${code}/package.json`));
        const tmp = `${target}.${process.pid}.tmp`;
        fs.copyFileSync(path.join(pkg, "4.0.0_best_int", `${code}.traineddata.gz`), tmp);
        fs.renameSync(tmp, target);
      }
      langs.push(code);
    } catch {
      // that language is unavailable
    }
  }
  return { dir, langs };
}

async function worker(): Promise<Worker> {
  workerPromise ??= (async () => {
    const { createWorker } = await import("tesseract.js");
    const { dir, langs } = langDir();
    if (langs.length === 0) throw new Error("Tesseract language data is missing");
    return createWorker(langs, 1, {
      langPath: dir,
      gzip: true,
      cacheMethod: "none",
      logger: () => undefined,
      errorHandler: () => undefined,
    });
  })();
  try {
    return await workerPromise;
  } catch (err) {
    workerPromise = null;
    throw err;
  }
}

/** Plain text → Markdown paragraphs (Tesseract has no structure beyond lines and blocks). */
export function ocrTextToMarkdown(text: string): string {
  return text
    .replace(/\r\n?/g, "\n")
    .split(/\n{2,}/)
    .map((p) =>
      p
        .replace(/-\n(?=[a-zäöüß])/g, "")
        .replace(/\s*\n\s*/g, " ")
        .trim(),
    )
    .filter(Boolean)
    .join("\n\n");
}

export async function tesseractTranscribe(image: { data: Uint8Array }): Promise<TranscribeResult> {
  const w = await worker();
  const { data } = await w.recognize(Buffer.from(image.data));
  return { markdown: ocrTextToMarkdown(data.text), engine: "tesseract" };
}

export async function closeTesseract(): Promise<void> {
  const p = workerPromise;
  workerPromise = null;
  if (p) await (await p).terminate().catch(() => undefined);
}
