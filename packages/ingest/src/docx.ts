/**
 * Word documents (.docx), including OneNote pages exported as Word: mammoth → HTML → Markdown.
 * Embedded images are dropped (alt text kept).
 */
import mammoth from "mammoth";
import { htmlFragmentToMarkdown } from "./html.js";
import type { Extracted } from "./types.js";

export async function extractDocx(
  bytes: Uint8Array,
  fileName = "document.docx",
): Promise<Extracted> {
  let html: string;
  let messages: { type: string; message: string }[];
  try {
    const r = await mammoth.convertToHtml(
      { buffer: Buffer.from(bytes) },
      // Images aren't stored: an empty src keeps only the alt text.
      { convertImage: mammoth.images.imgElement(() => Promise.resolve({ src: "" })) },
    );
    html = r.value;
    messages = r.messages;
  } catch {
    throw new Error("Not a Word document (.docx).");
  }
  const markdown = htmlFragmentToMarkdown(html);
  const h1 = /^#\s+(.+)$/m.exec(markdown)?.[1]?.trim();
  const title = (h1 || fileName.replace(/\.docx$/i, "")).slice(0, 300);
  const warnings = messages
    .filter((m) => m.type === "error")
    .slice(0, 3)
    .map((m) => m.message.split("\n")[0] ?? "");
  return { title, markdown: h1 ? markdown : `# ${title}\n\n${markdown}`, warnings };
}
