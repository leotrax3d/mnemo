/**
 * YouTube transcripts. With `yt-dlp` on the PATH its subtitles are used (most reliable);
 * otherwise the caption track listed on the watch page is fetched. Transcripts become
 * paragraphs of ~45 s, each starting with a `[mm:ss]` timestamp the agent can cite.
 */
import { spawn } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { Extracted, Progress } from "./types.js";

export type FetchLike = (url: string, init?: RequestInit) => Promise<Response>;

export function youtubeId(url: string): string | null {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  const host = u.hostname.replace(/^(www\.|m\.|music\.)/, "");
  let id: string | null = null;
  if (host === "youtu.be") id = u.pathname.slice(1).split("/")[0] ?? null;
  else if (host === "youtube.com" || host === "youtube-nocookie.com") {
    if (u.pathname === "/watch") id = u.searchParams.get("v");
    else id = /^\/(?:shorts|embed|live|v)\/([^/?#]+)/.exec(u.pathname)?.[1] ?? null;
  }
  return id && /^[A-Za-z0-9_-]{11}$/.test(id) ? id : null;
}

export interface Segment {
  start: number;
  text: string;
}

function stamp(sec: number): string {
  const s = Math.floor(sec);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Segments → timestamped paragraphs. Repeated rolling auto-caption lines are removed. */
export function segmentsToMarkdown(title: string, segs: Segment[], every = 45): string {
  const paras: string[] = [];
  let cur: string[] = [];
  let start = 0;
  let last = "";
  for (const s of segs) {
    const text = s.text.replace(/\s+/g, " ").trim();
    if (!text || text === last) continue;
    last = text;
    if (cur.length === 0) start = s.start;
    else if (s.start - start >= every) {
      paras.push(`[${stamp(start)}] ${cur.join(" ")}`);
      cur = [];
      start = s.start;
    }
    cur.push(text);
  }
  if (cur.length) paras.push(`[${stamp(start)}] ${cur.join(" ")}`);
  return `# ${title}\n\n${paras.join("\n\n")}`;
}

function decodeEntities(s: string): string {
  return s
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;/g, "'")
    .replace(/&#(\d+);/g, (_, n: string) => String.fromCodePoint(Number(n)));
}

/** WebVTT → segments (tags stripped; auto captions repeat the previous line, which is dropped). */
export function parseVtt(vtt: string): Segment[] {
  const out: Segment[] = [];
  const blocks = vtt.replace(/\r\n?/g, "\n").split(/\n{2,}/);
  const seen = new Set<string>();
  for (const b of blocks) {
    const lines = b.split("\n");
    const i = lines.findIndex((l) => l.includes("-->"));
    if (i < 0) continue;
    const m = /^(?:(\d+):)?(\d{1,2}):(\d{2})[.,](\d{3})/.exec(lines[i]?.trim() ?? "");
    if (!m) continue;
    const start = Number(m[1] ?? 0) * 3600 + Number(m[2]) * 60 + Number(m[3]) + Number(m[4]) / 1000;
    for (const raw of lines.slice(i + 1)) {
      const text = decodeEntities(raw.replace(/<[^>]+>/g, "")).trim();
      if (!text || seen.has(text)) continue;
      seen.add(text);
      out.push({ start, text });
    }
    if (seen.size > 50) {
      // Keep the dedupe window small: real repeats are adjacent.
      const keep = [...seen].slice(-20);
      seen.clear();
      for (const k of keep) seen.add(k);
    }
  }
  return out;
}

/* ------------------------------------------------------------------ yt-dlp */

function run(
  cmd: string,
  args: string[],
  signal?: AbortSignal,
): Promise<{ code: number; out: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      signal,
    });
    let out = "";
    child.stdout.on("data", (d: Buffer) => (out += d.toString("utf8")));
    child.on("error", reject);
    child.on("close", (code) => resolve({ code: code ?? 1, out }));
  });
}

export async function hasYtDlp(): Promise<boolean> {
  try {
    return (await run("yt-dlp", ["--version"])).code === 0;
  } catch {
    return false;
  }
}

async function viaYtDlp(
  id: string,
  signal?: AbortSignal,
): Promise<{ title: string; segs: Segment[] } | null> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-yt-"));
  try {
    const r = await run(
      "yt-dlp",
      [
        "--skip-download",
        "--write-subs",
        "--write-auto-subs",
        "--sub-langs",
        ".*-orig,en,de",
        "--sub-format",
        "vtt",
        "--no-warnings",
        "--no-playlist",
        "--print",
        "title",
        "--no-simulate",
        "-o",
        path.join(dir, "%(id)s.%(ext)s"),
        `https://www.youtube.com/watch?v=${id}`,
      ],
      signal,
    );
    if (r.code !== 0) return null;
    const files = fs.readdirSync(dir).filter((f) => f.endsWith(".vtt"));
    // Manual subs have no "-orig"/auto marker; prefer the original-language track.
    const pick =
      files.find((f) => f.includes("-orig")) ?? files.find((f) => /\.en\./.test(f)) ?? files[0];
    if (!pick) return null;
    const segs = parseVtt(fs.readFileSync(path.join(dir, pick), "utf8"));
    return { title: r.out.split("\n")[0]?.trim() || `YouTube ${id}`, segs };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* ------------------------------------------------------------------ watch page */

interface CaptionTrack {
  baseUrl: string;
  languageCode?: string;
  kind?: string;
}

/** Finds the JSON array after `"captionTracks":` in the watch page. */
export function captionTracks(html: string): CaptionTrack[] {
  const at = html.indexOf('"captionTracks":');
  if (at < 0) return [];
  const start = html.indexOf("[", at);
  let depth = 0;
  for (let i = start; i < html.length; i++) {
    const c = html[i];
    if (c === "[") depth++;
    else if (c === "]" && --depth === 0) {
      try {
        return JSON.parse(html.slice(start, i + 1)) as CaptionTrack[];
      } catch {
        return [];
      }
    }
  }
  return [];
}

function pageTitle(html: string): string | undefined {
  const m = /"videoDetails":\{[^}]*?"title":"((?:[^"\\]|\\.)*)"/.exec(html);
  if (m?.[1]) {
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      // fall through
    }
  }
  const t = /<title>([^<]*)<\/title>/.exec(html)?.[1];
  return t
    ? decodeEntities(t)
        .replace(/\s*-\s*YouTube$/, "")
        .trim()
    : undefined;
}

async function viaWatchPage(
  id: string,
  fetchFn: FetchLike,
  signal?: AbortSignal,
): Promise<{ title: string; segs: Segment[] }> {
  const res = await fetchFn(`https://www.youtube.com/watch?v=${id}&hl=en`, {
    headers: { "accept-language": "en,de;q=0.8" },
    ...(signal ? { signal } : {}),
  });
  if (!res.ok) throw new Error(`YouTube: HTTP ${res.status}`);
  const html = await res.text();
  const title = pageTitle(html) ?? `YouTube ${id}`;
  const tracks = captionTracks(html);
  const track = tracks.find((t) => t.kind !== "asr") ?? tracks[0];
  if (!track) throw new Error("This video has no captions. Install yt-dlp for more options.");
  const cap = await fetchFn(`${track.baseUrl}&fmt=json3`, signal ? { signal } : {});
  if (!cap.ok) throw new Error(`YouTube captions: HTTP ${cap.status}`);
  const body = await cap.text();
  if (!body.trim())
    throw new Error("YouTube returned an empty transcript. Install yt-dlp and try again.");
  const json = JSON.parse(body) as { events?: { tStartMs?: number; segs?: { utf8?: string }[] }[] };
  const segs: Segment[] = (json.events ?? [])
    .filter((e) => e.segs)
    .map((e) => ({
      start: (e.tStartMs ?? 0) / 1000,
      text: (e.segs ?? []).map((s) => s.utf8 ?? "").join(""),
    }));
  return { title, segs };
}

export async function extractYoutube(
  url: string,
  opts: { fetch?: FetchLike; signal?: AbortSignal; onProgress?: Progress; ytDlp?: boolean } = {},
): Promise<Extracted> {
  const id = youtubeId(url);
  if (!id) throw new Error("url: not a YouTube video link");
  const warnings: string[] = [];
  let got: { title: string; segs: Segment[] } | null = null;
  if (opts.ytDlp ?? (await hasYtDlp())) {
    opts.onProgress?.({ stage: "Downloading subtitles with yt-dlp" });
    got = await viaYtDlp(id, opts.signal).catch(() => null);
    if (!got) warnings.push("yt-dlp found no subtitles; used the watch page instead.");
  }
  if (!got) {
    opts.onProgress?.({ stage: "Fetching the transcript" });
    got = await viaWatchPage(id, opts.fetch ?? fetch, opts.signal);
  }
  if (got.segs.length === 0) throw new Error("The transcript is empty.");
  return {
    title: got.title.slice(0, 300),
    url: `https://www.youtube.com/watch?v=${id}`,
    markdown: segmentsToMarkdown(got.title, got.segs),
    warnings,
  };
}
