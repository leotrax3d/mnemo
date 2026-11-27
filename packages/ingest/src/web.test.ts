import { describe, expect, it } from "vitest";
import { extractArticle, extractHtmlDocument } from "./html.js";
import { extractImage, normalizeImage } from "./image.js";
import { textImage } from "./testing/make-pdf.js";
import { fetchUrl } from "./web.js";
import {
  captionTracks,
  extractYoutube,
  parseVtt,
  segmentsToMarkdown,
  youtubeId,
} from "./youtube.js";

const ARTICLE = `<!doctype html><html><head><title>Cells | Site</title><script>evil()</script></head><body>
<nav><a href="/">Home</a> <a href="/about">About</a></nav>
<article><h1>How cells work</h1>
<p>${"Cells are the smallest units of life and they carry out many processes. ".repeat(6)}</p>
<h2>Membrane</h2><p>The membrane controls what enters and leaves the cell, using proteins and channels.</p>
<table><tr><th>Part</th><th>Role</th></tr><tr><td>Nucleus</td><td>DNA</td></tr></table>
<img src="x.png" alt="Cell diagram"><img src="y.png">
</article><footer>© 2026 Site · Privacy</footer></body></html>`;

function res(
  body: string | Uint8Array<ArrayBuffer>,
  type: string,
  url = "https://example.org/page",
): Response {
  const r = new Response(body, { headers: { "content-type": type } });
  Object.defineProperty(r, "url", { value: url });
  return r;
}

describe("HTML", () => {
  it("extracts the article as Markdown without chrome or scripts", () => {
    const r = extractArticle(ARTICLE, "https://example.org/cells");
    expect(r.title).toBe("How cells work");
    expect(r.markdown).toMatch(/^# How cells work/);
    expect(r.markdown).toContain("## Membrane");
    expect(r.markdown).toContain("| Nucleus | DNA |");
    expect(r.markdown).toContain("[Image: Cell diagram]");
    expect(r.markdown).not.toMatch(/evil|Privacy|About/);
    expect(r.url).toBe("https://example.org/cells");
  });

  it("converts a whole exported note (OneNote HTML)", () => {
    const r = extractHtmlDocument(
      "<html><head><title>Week 1</title><style>p{}</style></head><body><p>Mitosis has <b>four</b> phases.</p></body></html>",
    );
    expect(r.markdown).toBe("# Week 1\n\nMitosis has **four** phases.");
  });
});

describe("fetchUrl", () => {
  it("dispatches HTML, PDF and text by content type", async () => {
    const html = await fetchUrl("https://example.org/page", {
      fetch: () => Promise.resolve(res(ARTICLE, "text/html; charset=utf-8")),
    });
    expect(html.kind).toBe("html");
    const pdf = await fetchUrl("https://example.org/a", {
      fetch: () =>
        Promise.resolve(
          res(
            new Uint8Array([37, 80, 68, 70]),
            "application/pdf",
            "https://example.org/files/Script.pdf",
          ),
        ),
    });
    expect(pdf).toMatchObject({ kind: "pdf", name: "Script.pdf" });
    const txt = await fetchUrl("https://example.org/notes.txt", {
      fetch: () => Promise.resolve(res("hello", "text/plain")),
    });
    expect(txt.kind === "text" && txt.extracted.markdown).toBe("hello");
  });

  it("rejects errors, binaries and other protocols", async () => {
    await expect(
      fetchUrl("https://x.org", {
        fetch: () => Promise.resolve(new Response("", { status: 404 })),
      }),
    ).rejects.toThrow(/HTTP 404/);
    await expect(
      fetchUrl("https://x.org", { fetch: () => Promise.resolve(res("x", "application/zip")) }),
    ).rejects.toThrow(/Unsupported/);
    await expect(fetchUrl("file:///etc/passwd")).rejects.toThrow(/http/);
  });
});

describe("YouTube", () => {
  it("recognizes video links", () => {
    expect(youtubeId("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=10")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://youtu.be/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe("dQw4w9WgXcQ");
    expect(youtubeId("https://example.org/watch?v=dQw4w9WgXcQ")).toBeNull();
  });

  it("parses VTT and drops rolling duplicates", () => {
    const vtt =
      "WEBVTT\n\n00:00:01.000 --> 00:00:03.000\n<c>Hello</c> there\n\n00:00:03.000 --> 00:00:05.000\nHello there\nnext line\n\n01:00:00.500 --> 01:00:02.000\nlate &amp; final";
    expect(parseVtt(vtt)).toEqual([
      { start: 1, text: "Hello there" },
      { start: 3, text: "next line" },
      { start: 3600.5, text: "late & final" },
    ]);
  });

  it("groups segments into timestamped paragraphs", () => {
    const md = segmentsToMarkdown("Talk", [
      { start: 0, text: "a" },
      { start: 30, text: "b" },
      { start: 50, text: "c" },
      { start: 3700, text: "d" },
    ]);
    expect(md).toBe("# Talk\n\n[0:00] a b\n\n[0:50] c\n\n[1:01:40] d");
  });

  it("falls back to the watch page caption track", async () => {
    const page = `<html><title>x</title><script>var ytInitialPlayerResponse = {"captions":{"playerCaptionsTracklistRenderer":{"captionTracks":[{"baseUrl":"https://www.youtube.com/api/timedtext?v=dQw4w9WgXcQ&lang=en","languageCode":"en","kind":"asr"}]}},"videoDetails":{"videoId":"dQw4w9WgXcQ","title":"Cell \\"Biology\\""}};</script></html>`;
    expect(captionTracks(page)).toHaveLength(1);
    const calls: string[] = [];
    const r = await extractYoutube("https://youtu.be/dQw4w9WgXcQ", {
      ytDlp: false,
      fetch: (url) => {
        calls.push(url);
        if (url.includes("timedtext"))
          return Promise.resolve(
            res(
              JSON.stringify({
                events: [
                  { tStartMs: 0, segs: [{ utf8: "Hi " }, { utf8: "class" }] },
                  { tStartMs: 2000 },
                ],
              }),
              "application/json",
            ),
          );
        return Promise.resolve(res(page, "text/html"));
      },
    });
    expect(r.title).toBe('Cell "Biology"');
    expect(r.markdown).toBe('# Cell "Biology"\n\n[0:00] Hi class');
    expect(calls[1]).toContain("fmt=json3");
  });

  it("explains videos without captions", async () => {
    await expect(
      extractYoutube("https://youtu.be/dQw4w9WgXcQ", {
        ytDlp: false,
        fetch: () => Promise.resolve(res("<html></html>", "text/html")),
      }),
    ).rejects.toThrow(/no captions/);
  });
});

describe("images", () => {
  it("downscales and transcribes", async () => {
    const img = await textImage(["Board photo"], 3200, 400);
    const norm = await normalizeImage(img.png);
    expect(norm.width).toBe(1600);
    expect(norm.mediaType).toBe("image/png");
    const r = await extractImage(img.png, "board.png", {
      transcribe: () =>
        Promise.resolve({
          markdown: "## Board\n\nE = mc^2",
          engine: "vision",
          usage: { input: 900, output: 12 },
        }),
    });
    expect(r.markdown).toBe("# board\n\n## Board\n\nE = mc^2");
    expect(r.usage).toEqual({ input: 900, output: 12 });
  });

  it("rejects broken images and images without text", async () => {
    await expect(normalizeImage(new Uint8Array([1, 2, 3]))).rejects.toThrow(/Couldn't read/);
    const img = await textImage([""], 100, 100);
    await expect(
      extractImage(img.png, "blank.png", {
        transcribe: () => Promise.resolve({ markdown: " ", engine: "tesseract" }),
      }),
    ).rejects.toThrow(/No text/);
  });
});
