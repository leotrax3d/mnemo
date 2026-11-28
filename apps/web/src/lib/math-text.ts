/**
 * Template text for display: `{d}` becomes bold `d` in prose; inside `$…$` it stays `{d}`,
 * which KaTeX renders as a plain `d`.
 */
export function markPlaceholders(text: string): string {
  return text
    .split(/(\$\$[\s\S]*?\$\$|\$[^$]*\$)/)
    .map((part, i) => (i % 2 ? part : part.replace(/\{([A-Za-z][A-Za-z0-9_]*)\}/g, "**$1**")))
    .join("");
}
