/**
 * Mind map → SVG for print: a left-to-right tree (root on the left, leaves stacked top to
 * bottom, parents centered on their children), rounded node boxes, curved links. Text widths
 * come from a measure function so the PDF exporter can use the embedded font's metrics.
 */
import type { MindmapNode } from "@mnemo/core";
import { escapeHtml } from "./markdown-html.js";

export interface SvgLayoutOptions {
  /** Width of `text` at `size` pt. */
  measure: (text: string, size: number, bold: boolean) => number;
  fontFamily?: string;
}

interface Placed {
  node: MindmapNode;
  depth: number;
  label: string;
  x: number;
  y: number;
  w: number;
  h: number;
  children: Placed[];
}

const GAP_X = 36;
const GAP_Y = 10;
const PAD_X = 10;
const MAX_LABEL = 48;

function fontSize(depth: number): number {
  return depth === 0 ? 16 : depth === 1 ? 12 : 10.5;
}

function clipLabel(s: string): string {
  const t = s.replace(/\s+/g, " ").trim();
  return t.length > MAX_LABEL ? `${t.slice(0, MAX_LABEL - 1)}…` : t;
}

export function mindmapSvg(
  root: MindmapNode,
  opts: SvgLayoutOptions,
): { svg: string; width: number; height: number } {
  const colX: number[] = [];
  const colW: number[] = [];
  const build = (node: MindmapNode, depth: number): Placed => {
    const label = clipLabel(node.label);
    const size = fontSize(depth);
    const w = opts.measure(label, size, depth < 2) + PAD_X * 2;
    const h = size + 14;
    colW[depth] = Math.max(colW[depth] ?? 0, w);
    return {
      node,
      depth,
      label,
      x: 0,
      y: 0,
      w,
      h,
      children: node.children.map((c) => build(c, depth + 1)),
    };
  };
  const tree = build(root, 0);
  colW.forEach(
    (_w, d) => (colX[d] = d === 0 ? 0 : (colX[d - 1] ?? 0) + (colW[d - 1] ?? 0) + GAP_X),
  );

  let cursor = 0;
  const place = (p: Placed): void => {
    p.x = colX[p.depth] ?? 0;
    if (p.children.length === 0) {
      p.y = cursor;
      cursor += p.h + GAP_Y;
      return;
    }
    p.children.forEach(place);
    const first = p.children[0];
    const last = p.children[p.children.length - 1];
    if (!first || !last) return;
    const mid = (first.y + first.h / 2 + last.y + last.h / 2) / 2;
    p.y = mid - p.h / 2;
  };
  place(tree);

  const all: Placed[] = [];
  const collect = (p: Placed) => {
    all.push(p);
    p.children.forEach(collect);
  };
  collect(tree);
  const minY = Math.min(...all.map((p) => p.y));
  const maxY = Math.max(...all.map((p) => p.y + p.h));
  const width = Math.max(...all.map((p) => p.x + p.w));
  const height = maxY - minY;
  const font = escapeHtml(opts.fontFamily ?? "Helvetica");

  const parts: string[] = [];
  for (const p of all) {
    for (const c of p.children) {
      const x1 = p.x + p.w;
      const y1 = p.y + p.h / 2 - minY;
      const x2 = c.x;
      const y2 = c.y + c.h / 2 - minY;
      const mx = (x1 + x2) / 2;
      parts.push(
        `<path d="M${x1.toFixed(1)} ${y1.toFixed(1)} C${mx.toFixed(1)} ${y1.toFixed(1)} ${mx.toFixed(1)} ${y2.toFixed(1)} ${x2.toFixed(1)} ${y2.toFixed(1)}" fill="none" stroke="#a1a1aa" stroke-width="1"/>`,
      );
    }
  }
  for (const p of all) {
    const y = p.y - minY;
    const size = fontSize(p.depth);
    const root = p.depth === 0;
    parts.push(
      `<rect x="${p.x.toFixed(1)}" y="${y.toFixed(1)}" width="${p.w.toFixed(1)}" height="${p.h.toFixed(1)}" rx="6" fill="${root ? "#18181b" : "#ffffff"}" stroke="${root ? "#18181b" : "#d4d4d8"}" stroke-width="1"/>`,
      `<text x="${(p.x + PAD_X).toFixed(1)}" y="${(y + p.h / 2 + size * 0.35).toFixed(1)}" font-family="${font}" font-size="${size}" font-weight="${p.depth < 2 ? "bold" : "normal"}" fill="${root ? "#fafafa" : "#18181b"}">${escapeHtml(p.label)}</text>`,
    );
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="${width.toFixed(1)}" height="${height.toFixed(1)}" viewBox="0 0 ${width.toFixed(1)} ${height.toFixed(1)}">${parts.join("")}</svg>`;
  return { svg, width, height };
}
