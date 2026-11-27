/**
 * URL ingest: YouTube links get their transcript, HTML pages their main article, and PDFs or
 * plain text behind a URL go to the matching extractor. Downloads are capped and time out.
 */
import { extractArticle } from "./html.js";
import { guardedFetch } from "./net-guard.js";
import { extractYoutube, youtubeId, type FetchLike } from "./youtube.js";
import type { Extracted, Progress } from "./types.js";

export const MAX_DOWNLOAD_BYTES = 30 * 1024 * 1024;
const TIMEOUT_MS = 30_000;

export type Fetched =
  | { kind: "html"; extracted: Extracted }
  | { kind: "youtube"; extracted: Extracted }
  | { kind: "text"; extracted: Extracted }
  | { kind: "pdf"; bytes: Uint8Array; name: string };

async function readCapped(res: Response, max: number): Promise<Uint8Array> {
  const len = Number(res.headers.get("content-length") ?? 0);
  if (len > max)
    throw new Error(`The download is too large (over ${Math.round(max / 1048576)} MB).`);
  if (!res.body) return new Uint8Array(await res.arrayBuffer());
  const parts: Uint8Array[] = [];
  let size = 0;
  for await (const chunk of res.body as unknown as AsyncIterable<Uint8Array>) {
    size += chunk.length;
    if (size > max)
      throw new Error(`The download is too large (over ${Math.round(max / 1048576)} MB).`);
    parts.push(chunk);
  }
  const out = new Uint8Array(size);
  let at = 0;
  for (const p of parts) {
    out.set(p, at);
    at += p.length;
  }
  return out;
}

function charset(contentType: string): string {
  return /charset=([\w-]+)/i.exec(contentType)?.[1]?.toLowerCase() ?? "utf-8";
}

export async function fetchUrl(
  url: string,
  opts: { fetch?: FetchLike; signal?: AbortSignal; onProgress?: Progress; ytDlp?: boolean } = {},
): Promise<Fetched> {
  const u = new URL(url);
  if (u.protocol !== "http:" && u.protocol !== "https:") throw new Error("url: only http(s) links");
  if (youtubeId(url)) return { kind: "youtube", extracted: await extractYoutube(url, opts) };
  // Default fetch refuses local network addresses (see net-guard.ts); tests inject their own.
  const fetchFn = opts.fetch ?? guardedFetch();
  const timeout = AbortSignal.timeout(TIMEOUT_MS);
  const signal = opts.signal ? AbortSignal.any([opts.signal, timeout]) : timeout;
  opts.onProgress?.({ stage: "Downloading the page" });
  const res = await fetchFn(url, {
    redirect: "follow",
    signal,
    headers: {
      "user-agent": "Mozilla/5.0 (compatible; Mnemo self-hosted learning app)",
      accept: "text/html,application/xhtml+xml,application/pdf,text/plain;q=0.9,*/*;q=0.5",
    },
  });
  if (!res.ok) throw new Error(`HTTP ${res.status} from ${u.hostname}`);
  const type = res.headers.get("content-type") ?? "";
  const bytes = await readCapped(res, MAX_DOWNLOAD_BYTES);
  const finalUrl = res.url || url;
  if (/application\/pdf/i.test(type) || /\.pdf$/i.test(new URL(finalUrl).pathname)) {
    const name = decodeURIComponent(new URL(finalUrl).pathname.split("/").pop() || "download.pdf");
    return { kind: "pdf", bytes, name: name.endsWith(".pdf") ? name : `${name}.pdf` };
  }
  const text = new TextDecoder(charset(type)).decode(bytes);
  if (/text\/(plain|markdown)/i.test(type)) {
    const title = u.pathname.split("/").pop() || u.hostname;
    return { kind: "text", extracted: { title, url: finalUrl, markdown: text, warnings: [] } };
  }
  if (type && !/html|xml/i.test(type))
    throw new Error(`Unsupported content type: ${type.split(";")[0]}`);
  opts.onProgress?.({ stage: "Extracting the article" });
  return { kind: "html", extracted: extractArticle(text, finalUrl) };
}
