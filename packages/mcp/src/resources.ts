/**
 * MCP resources hold the detail so tool descriptions can stay short:
 * - mnemo://schema/<type>: compact shape + one gold example
 * - mnemo://guide/<skill>: the skill body
 * - mnemo://workspace/summary: objects and sources at a glance
 */
import {
  EDGE_ENDS,
  EDGE_LINES,
  EDGE_SHAPES,
  EDGE_WEIGHTS,
  NODE_EMPHASES,
  NODE_FILLS,
  NODE_SHAPES,
  OBJECT_TYPES,
  PALETTE_HUES,
  VISUAL_ICONS,
  isObjectType,
  type ObjectType,
} from "@mnemo/core";
import { SKILL_NAMES, getSkill, loadSkills } from "@mnemo/skills";
import {
  ErrorCode,
  McpError,
  type ReadResourceResult,
  type Resource,
  type ResourceTemplate,
} from "@modelcontextprotocol/sdk/types.js";
import type { MnemoApi } from "./api.js";

const META = "title, tags?: string[], sourceRefs?: [{sourceId, chunk?, page?}]";

/** Compact, human-readable shapes. Markdown + KaTeX ($…$) work in every text field. */
export const SCHEMA_TEXT: Record<ObjectType, string> = {
  deck: `deck: { ${META}, cards[]: { kind: basic|reverse|cloze = basic, front, back (empty for cloze), hint?, extra? } }
- cloze front contains {{c1::answer}} (several: c1, c2…); reverse cards train both directions.
- back ≤ 25 words; details in extra.`,
  vocab: `vocab: { ${META}, langFrom, langTo, entries[]: { term, translation, example?, gender?: m|f|n|c, notes? } }
- langFrom/langTo are language tags ("de", "pt-BR"); entries train both directions.`,
  mindmap: `mindmap: { ${META}, root: { label, note?, color?, children[]: node } }
- Create nested nodes without ids. add_items uses { parentId, label, note?, color?, style?, edgeStyle?, children? }. update_items uses the node id and changed fields; null clears a visual override.
- Color: ${PALETTE_HUES.join("|")}. Use the same hue for related nodes and at most five hues per map.
- Node style: { shape?: ${NODE_SHAPES.join("|")}, fill?: ${NODE_FILLS.join("|")}, emphasis?: ${NODE_EMPHASES.join("|")}, icon?: ${VISUAL_ICONS.join("|")} }.
- Incoming edge style: { line?: ${EDGE_LINES.join("|")}, weight?: ${EDGE_WEIGHTS.join("|")}, ends?: ${EDGE_ENDS.join("|")}, shape?: ${EDGE_SHAPES.join("|")}, animated?: boolean }. Arrows are cause or sequence, dashed is weak or optional, dotted is example, bold is core.
- ≤ 3 levels below root, ≤ 7 children per node, keyword labels.`,
  sheet: `sheet: { ${META}, sections[]: { heading, markdown } }
- markdown: GFM, callouts "> [!NOTE|TIP|WARNING|IMPORTANT]", KaTeX $…$ / $$…$$, \`\`\`mermaid blocks.`,
  quiz: `quiz: { ${META}, questions[]: { kind: single|multi|truefalse|short, prompt, options?: string[2-10], answer, explanation } }
- answer: single → option index; multi → index array; truefalse → boolean (no options); short → expected text (no options).`,
  animation: `animation: { ${META}, kind: steps|timeline|process = steps, steps[]: { title, text?, scene? } }
scene: { aspect?: 16:9|4:3|1:1, elements[] (≤ 80), highlight?: elementId[] }
element (x, y, w, h on a 0-100 grid; tone: default|muted|primary|success|warning|danger):
- { kind: "shape", id, shape: rect|circle|ellipse|diamond, x, y, w? = 10, h? = 10, label?, tone? }
- { kind: "label", id, x, y, text, size?: sm|md|lg, tone? }
- { kind: "arrow", id, from: elementId|{x,y}, to: elementId|{x,y}, label?, tone? }
- Keep element ids stable across steps; arrows and highlight must reference existing ids.`,
  image_occlusion: `image_occlusion: { ${META}, image: { asset, width?, height?, alt? }, mode: hide_one|hide_all = hide_one, masks[]: { shape: rect|ellipse = rect, x, y, w, h, label, hint?, proposed? } }
- Create with create_image_occlusion(sourceId of an image source); Mnemo copies the image.
- x, y, w, h are percent of the image (0-100, top-left origin). One mask per label, covering the label text or the part.
- Your masks are saved as proposed; the user confirms them. Each confirmed mask becomes a review item.`,
  math_generator: `math_generator: { ${META}, templates[]: { text, vars: { name: [min, max, step] }, answer, unit?, tolerance?, decimals?, explanation? } }
- text: the question with {name} placeholders (Markdown + KaTeX). Every placeholder must be a var.
- answer: a formula over the vars, e.g. "d/t", "sqrt(a^2 + b^2)". Allowed: + - * / ^ mod, parentheses, pi, e, sqrt cbrt abs round floor ceil min max sin cos tan asin acos atan log log10 log2 exp pow.
- Mnemo draws values from the ranges and computes the answer; never put numbers you computed in the template.
- decimals rounds the answer; tolerance is absolute (default: half the last decimal, or 0.1 %).`,
};

export const STATIC_RESOURCES: Resource[] = [
  {
    uri: "mnemo://workspace/summary",
    name: "workspace-summary",
    description: "Objects and sources in this workspace",
    mimeType: "text/markdown",
  },
  ...OBJECT_TYPES.map((t) => ({
    uri: `mnemo://schema/${t}`,
    name: `schema-${t}`,
    description: `Shape and example of a ${t}`,
    mimeType: "text/markdown",
  })),
  ...SKILL_NAMES.map((s) => ({
    uri: `mnemo://guide/${s}`,
    name: `guide-${s}`,
    description: getSkill(s)?.description ?? s,
    mimeType: "text/markdown",
  })),
];

export const RESOURCE_TEMPLATES: ResourceTemplate[] = [
  {
    uriTemplate: "mnemo://schema/{type}",
    name: "schema",
    description: `Object shape + example. type: ${OBJECT_TYPES.join("|")}`,
    mimeType: "text/markdown",
  },
  {
    uriTemplate: "mnemo://guide/{skill}",
    name: "guide",
    description: `How to do a task well. skill: ${SKILL_NAMES.join("|")}`,
    mimeType: "text/markdown",
  },
];

/** First gold example whose tool creates the given type. */
function exampleFor(type: ObjectType): string | undefined {
  for (const s of loadSkills()) {
    const ex = s.examples.find((e) => e.tool === `create_${type}`);
    if (ex) return JSON.stringify(ex.input);
  }
  return undefined;
}

export function schemaText(type: ObjectType): string {
  const ex = exampleFor(type);
  return `${SCHEMA_TEXT[type]}${ex ? `\n\nExample create_${type} input:\n${ex}` : ""}\n`;
}

async function summaryText(api: MnemoApi): Promise<string> {
  const [ws, objects, sources] = await Promise.all([
    api.workspace(),
    api.listObjects(),
    api.listSources(),
  ]);
  const lines = [`# ${ws.name}`, "", `## Objects (${objects.length})`];
  for (const o of objects)
    lines.push(`- ${o.id} · ${o.type} · ${o.title} · ${o.itemCount} items · quality ${o.quality}`);
  if (objects.length === 0) lines.push("- none yet");
  lines.push("", `## Sources (${sources.length})`);
  for (const s of sources) lines.push(`- ${s.id} · ${s.kind} · ${s.title} · ${s.chunks} chunks`);
  if (sources.length === 0) lines.push("- none");
  return `${lines.join("\n")}\n`;
}

function text(uri: string, body: string): ReadResourceResult {
  return { contents: [{ uri, mimeType: "text/markdown", text: body }] };
}

export async function readResource(api: MnemoApi, uri: string): Promise<ReadResourceResult> {
  const m = /^mnemo:\/\/(schema|guide|workspace)\/([\w-]+)$/.exec(uri);
  const kind = m?.[1];
  const key = m?.[2] ?? "";
  if (kind === "schema" && isObjectType(key)) return text(uri, schemaText(key));
  if (kind === "guide") {
    const skill = getSkill(key);
    if (skill) return text(uri, `${skill.body}\n`);
  }
  if (kind === "workspace" && key === "summary") return text(uri, await summaryText(api));
  throw new McpError(ErrorCode.InvalidParams, `unknown resource "${uri}"`);
}
