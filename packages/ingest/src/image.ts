/**
 * Images (board photos, notebook pages, screenshots): decoded, downscaled to at most
 * `MAX_SIDE` px (vision cost grows with pixels) and re-encoded, then transcribed to Markdown.
 */
import type { Extracted, ImageInput, Progress, Transcriber } from "./types.js";

export const MAX_SIDE = 1600;

/** Decodes any common image format and returns a bounded PNG (sharp text) or JPEG (photos). */
export async function normalizeImage(
  bytes: Uint8Array,
): Promise<ImageInput & { width: number; height: number }> {
  const { createCanvas, loadImage } = await import("@napi-rs/canvas");
  let img: Awaited<ReturnType<typeof loadImage>>;
  try {
    img = await loadImage(Buffer.from(bytes));
  } catch {
    throw new Error("Couldn't read this image (supported: PNG, JPEG, WebP, GIF, BMP).");
  }
  const scale = Math.min(1, MAX_SIDE / Math.max(img.width, img.height));
  const width = Math.max(1, Math.round(img.width * scale));
  const height = Math.max(1, Math.round(img.height * scale));
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.drawImage(img, 0, 0, width, height);
  // Photos compress far better as JPEG; PNG input (screenshots, scans) stays PNG.
  const isPng = bytes[0] === 0x89 && bytes[1] === 0x50;
  return isPng
    ? { data: new Uint8Array(canvas.toBuffer("image/png")), mediaType: "image/png", width, height }
    : {
        data: new Uint8Array(canvas.toBuffer("image/jpeg", 85)),
        mediaType: "image/jpeg",
        width,
        height,
      };
}

export async function extractImage(
  bytes: Uint8Array,
  fileName: string,
  opts: { transcribe: Transcriber; onProgress?: Progress | undefined },
): Promise<Extracted> {
  opts.onProgress?.({ stage: "Preparing the image" });
  const img = await normalizeImage(bytes);
  opts.onProgress?.({ stage: "Transcribing the image" });
  const r = await opts.transcribe({ data: img.data, mediaType: img.mediaType });
  const title = fileName.replace(/\.[a-z0-9]+$/i, "").slice(0, 300) || "Image";
  const body = r.markdown.trim();
  if (!body) throw new Error("No text was found in this image.");
  return {
    title,
    markdown: body.startsWith("# ") ? body : `# ${title}\n\n${body}`,
    ocr: [{ page: 1, engine: r.engine }],
    ...(r.usage ? { usage: r.usage } : {}),
    warnings: [],
  };
}
