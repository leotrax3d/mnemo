/**
 * HTML → Markdown. Web pages go through Readability first (main article only); exported notes
 * (OneNote, Notion) are converted whole. Scripts, styles, navigation chrome and images are
 * dropped (images keep their alt text), so the agent pays only for the text.
 */
import { Readability } from "@mozilla/readability";
import { parseHTML } from "linkedom";
import { createRequire } from "node:module";
import TurndownService from "turndown";
import type { Extracted } from "./types.js";

// CommonJS plugin without type declarations: tables and strikethrough for Turndown.
const { gfm } = createRequire(import.meta.url)("@joplin/turndown-plugin-gfm") as {
  gfm: TurndownService.Plugin;
};

function turndown(): TurndownService {
  const td = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-",
    emDelimiter: "*",
    hr: "---",
  });
  td.use(gfm);
  td.remove(["script", "style", "noscript", "iframe", "object", "embed", "form", "button"]);
  td.remove((node) => node.nodeName.toLowerCase() === "svg");
  td.addRule("img", {
    filter: "img",
    replacement: (_content, node) => {
      const alt = (node as { getAttribute?: (n: string) => string | null }).getAttribute?.("alt");
      return alt?.trim() ? `[Image: ${alt.trim()}]` : "";
    },
  });
  return td;
}

const NBSP = String.fromCharCode(0xa0);

/** Collapses the blank-line noise Turndown leaves behind. */
export function tidyMarkdown(md: string): string {
  return md
    .replace(/\r\n?/g, "\n")
    .replace(/[ \t]+\n/g, "\n")
    .replace(/\n{3,}/g, "\n\n")
    .replaceAll(NBSP, " ")
    .trim();
}

export function htmlFragmentToMarkdown(html: string): string {
  return tidyMarkdown(turndown().turndown(html));
}

type LinkedDocument = ReturnType<typeof parseHTML>["document"];
/** Readability's own parameter type (a DOM Document), without needing the DOM lib here. */
type ReadabilityDoc = ConstructorParameters<typeof Readability>[0];

function docTitle(document: LinkedDocument): string | undefined {
  const t =
    document.querySelector("title")?.textContent ?? document.querySelector("h1")?.textContent;
  return t?.replace(/\s+/g, " ").trim().slice(0, 300) || undefined;
}

/** A web page: Readability picks the article; falls back to the whole body. */
export function extractArticle(html: string, url?: string): Extracted {
  const { document } = parseHTML(html);
  const warnings: string[] = [];
  let title = docTitle(document);
  // Readability removes the article's own H1 from its content; remember it first.
  const pageH1 = (document.querySelector("article h1, main h1, h1")?.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim();
  let content: string | null = null;
  try {
    const article = new Readability(document as unknown as ReadabilityDoc, {
      charThreshold: 200,
    }).parse();
    if (article?.content) {
      content = article.content;
      if (article.title?.trim()) title = article.title.trim().slice(0, 300);
    }
  } catch {
    // Readability failed: use the body.
  }
  if (!content) {
    const { document: fresh } = parseHTML(html);
    content = String(fresh.body?.innerHTML ?? html);
    warnings.push("Couldn't find a main article; the whole page was used.");
  }
  let markdown = htmlFragmentToMarkdown(content);
  const h1 = /^# (.+)$/.exec(markdown.split("\n")[0] ?? "")?.[1]?.trim();
  if (h1) title = h1.slice(0, 300);
  else {
    // "Article | Site" / "Article - Site": keep the article part.
    title = pageH1 || title?.replace(/\s+[|–—-]\s+[^|–—-]{1,40}$/, "").trim() || title;
    if (title) {
      title = title.slice(0, 300);
      markdown = `# ${title}\n\n${markdown}`;
    }
  }
  return { ...(title ? { title } : {}), ...(url ? { url } : {}), markdown, warnings };
}

/** An exported note page (OneNote / Notion HTML): the whole body, no Readability. */
export function extractHtmlDocument(html: string): Extracted {
  const { document } = parseHTML(html);
  const title = docTitle(document);
  for (const el of document.querySelectorAll("head, script, style")) el.remove();
  let markdown = htmlFragmentToMarkdown(String(document.body?.innerHTML ?? html));
  if (title && !markdown.startsWith("# ")) markdown = `# ${title}\n\n${markdown}`;
  return { ...(title ? { title } : {}), markdown, warnings: [] };
}
