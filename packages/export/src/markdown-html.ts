/**
 * Minimal Markdown → HTML for Anki fields. Cards are short: paragraphs, line breaks, lists,
 * bold/italic/code and math. KaTeX `$…$` / `$$…$$` become MathJax `\(…\)` / `\[…\]`, which Anki
 * renders natively. Everything else is escaped.
 */
export function escapeHtml(s: string): string {
  return s
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

/** Private-use character marking math placeholders (never in real text). */
const MARK = String.fromCharCode(0xe000);

function inline(s: string): string {
  const math: string[] = [];
  // Placeholders use a private-use character so escaping and emphasis rules skip the math.
  let out = s
    .replace(
      /\$\$([^$]+)\$\$/g,
      (_m, tex: string) => `${MARK}${math.push(`\\[${tex}\\]`) - 1}${MARK}`,
    )
    .replace(
      /\$([^$\n]+)\$/g,
      (_m, tex: string) => `${MARK}${math.push(`\\(${tex}\\)`) - 1}${MARK}`,
    );
  out = escapeHtml(out)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>")
    .replace(/(^|[^*])\*([^*\s][^*]*)\*/g, "$1<i>$2</i>")
    .replace(/(^|\W)_([^_\s][^_]*)_(?=\W|$)/g, "$1<i>$2</i>");
  return out.replace(new RegExp(`${MARK}(\\d+)${MARK}`, "g"), (_m, i: string) =>
    escapeHtml(math[Number(i)] ?? ""),
  );
}

export function markdownToHtml(md: string): string {
  const blocks = md
    .replace(/\r\n/g, "\n")
    .trim()
    .split(/\n{2,}/);
  return blocks
    .map((block) => {
      const lines = block.split("\n");
      if (lines.every((l) => /^\s*[-*+]\s+/.test(l)))
        return `<ul>${lines.map((l) => `<li>${inline(l.replace(/^\s*[-*+]\s+/, ""))}</li>`).join("")}</ul>`;
      if (lines.every((l) => /^\s*\d+[.)]\s+/.test(l)))
        return `<ol>${lines.map((l) => `<li>${inline(l.replace(/^\s*\d+[.)]\s+/, ""))}</li>`).join("")}</ol>`;
      const h = /^(#{1,6})\s+(.*)$/.exec(block);
      if (h && lines.length === 1) return `<b>${inline(h[2] ?? "")}</b>`;
      return lines.map(inline).join("<br>");
    })
    .join("<br><br>");
}
