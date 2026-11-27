/**
 * Test fixtures: builds small, valid PDFs in memory. Text pages use Helvetica with explicit font
 * sizes (so heading detection can be tested); image pages hold one full-page RGB image, like a
 * scan with no text layer.
 */
import zlib from "node:zlib";

export type PdfLine = { text: string; size?: number };
export type PdfPage =
  { lines: PdfLine[] } | { image: { width: number; height: number; rgb: Uint8Array } };

function esc(s: string): string {
  return s.replace(/[\\()]/g, (c) => `\\${c}`);
}

export function makePdf(pages: PdfPage[], title?: string): Uint8Array {
  const objs: (string | Buffer)[] = [];
  const add = (body: string | Buffer): number => {
    objs.push(body);
    return objs.length;
  };
  const catalog = add("");
  const pagesObj = add("");
  const font = add("<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>");
  const info = title ? add(`<< /Title (${esc(title)}) >>`) : 0;
  const kids: number[] = [];
  for (const p of pages) {
    let content: string;
    let resources: string;
    if ("lines" in p) {
      let y = 760;
      const ops = p.lines.map((l) => {
        const size = l.size ?? 11;
        y -= size * 1.6;
        return `BT /F1 ${size} Tf 56 ${y.toFixed(1)} Td (${esc(l.text)}) Tj ET`;
      });
      content = ops.join("\n");
      resources = `<< /Font << /F1 ${font} 0 R >> >>`;
    } else {
      const { width, height, rgb } = p.image;
      const data = zlib.deflateSync(Buffer.from(rgb));
      const img = add(
        Buffer.concat([
          Buffer.from(
            `<< /Type /XObject /Subtype /Image /Width ${width} /Height ${height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /FlateDecode /Length ${data.length} >>\nstream\n`,
          ),
          data,
          Buffer.from("\nendstream"),
        ]),
      );
      content = `q 612 0 0 792 0 0 cm /Im1 Do Q`;
      resources = `<< /XObject << /Im1 ${img} 0 R >> >>`;
    }
    const stream = add(
      `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    );
    kids.push(
      add(
        `<< /Type /Page /Parent ${pagesObj} 0 R /MediaBox [0 0 612 792] /Resources ${resources} /Contents ${stream} 0 R >>`,
      ),
    );
  }
  objs[catalog - 1] = `<< /Type /Catalog /Pages ${pagesObj} 0 R >>`;
  objs[pagesObj - 1] =
    `<< /Type /Pages /Kids [${kids.map((k) => `${k} 0 R`).join(" ")}] /Count ${kids.length} >>`;

  const parts: Buffer[] = [Buffer.from("%PDF-1.4\n")];
  const offsets: number[] = [];
  let pos = parts[0]?.length ?? 0;
  objs.forEach((body, i) => {
    offsets.push(pos);
    const chunk = Buffer.concat([
      Buffer.from(`${i + 1} 0 obj\n`),
      typeof body === "string" ? Buffer.from(body) : body,
      Buffer.from("\nendobj\n"),
    ]);
    parts.push(chunk);
    pos += chunk.length;
  });
  const xref = [
    `xref\n0 ${objs.length + 1}\n0000000000 65535 f \n`,
    ...offsets.map((o) => `${String(o).padStart(10, "0")} 00000 n \n`),
    `trailer\n<< /Size ${objs.length + 1} /Root ${catalog} 0 R${info ? ` /Info ${info} 0 R` : ""} >>\nstartxref\n${pos}\n%%EOF\n`,
  ].join("");
  parts.push(Buffer.from(xref));
  return new Uint8Array(Buffer.concat(parts));
}

/** Renders black text on white into raw RGB pixels (for scanned-page and image fixtures). */
export async function textImage(
  lines: string[],
  width = 900,
  height = 300,
): Promise<{ width: number; height: number; rgb: Uint8Array; png: Uint8Array }> {
  const { createCanvas } = await import("@napi-rs/canvas");
  const canvas = createCanvas(width, height);
  const ctx = canvas.getContext("2d");
  ctx.fillStyle = "#fff";
  ctx.fillRect(0, 0, width, height);
  ctx.fillStyle = "#000";
  ctx.font = "48px sans-serif";
  lines.forEach((l, i) => ctx.fillText(l, 40, 80 + i * 70));
  const rgba = ctx.getImageData(0, 0, width, height).data;
  const rgb = new Uint8Array(width * height * 3);
  for (let i = 0, j = 0; i < rgba.length; i += 4, j += 3) {
    rgb[j] = rgba[i] ?? 0;
    rgb[j + 1] = rgba[i + 1] ?? 0;
    rgb[j + 2] = rgba[i + 2] ?? 0;
  }
  return { width, height, rgb, png: new Uint8Array(canvas.toBuffer("image/png")) };
}
