/**
 * HTML → Markdown. Web pages go through Readability first (main article only); exported notes
 * (OneNote, Notion) are converted whole. Scripts, styles, navigation chrome and images are
 * dropped (images keep their alt text), so the agent pays only for the text.
 */
import { Readability } from "@mozilla/readability";
import { gfm } from "@joplin/turndown-plugin-gfm";
import { parseHTML } from "linkedom";
import TurndownService from "turndown";
import type { Extracted } from "./types.js";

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

function docTitle(document: Document): string | undefined {
  const t =
    document.querySelector("title")?.textContent ?? document.querySelector("h1")?.textContent;
  return t?.replace(/\s+/g, " ").trim().slice(0, 300) || undefined;
}

/** A web page: Readability picks the article; falls back to the whole body. */
export function extractArticle(html: string, url?: string): Extracted {
  const { document } = parseHTML(html);
  const warnings: string[] = [];
  let title = docTitle(document as unknown as Document);
  // Readability removes the article's own H1 from its content; remember it first.
  const pageH1 = (document.querySelector("article h1, main h1, h1")?.textContent ?? "")
    .replace(/\s+/g, " ")
    .trim();
  let content: string | null = null;
  try {
    const article = new Readability(document as unknown as Document, {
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
    content = fresh.body?.innerHTML ?? html;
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
  const title = docTitle(document as unknown as Document);
  for (const el of document.querySelectorAll("head, script, style")) el.remove();
  let markdown = htmlFragmentToMarkdown(document.body?.innerHTML ?? html);
  if (title && !markdown.startsWith("# ")) markdown = `# ${title}\n\n${markdown}`;
  return { ...(title ? { title } : {}), markdown, warnings: [] };
}
