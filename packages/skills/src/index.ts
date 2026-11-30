/**
 * Agent skills: the single source of truth for how agents use Mnemo's tools.
 * Each `packages/skills/<name>/` has `skill.md` (frontmatter + body) and `examples/*.json`.
 * Generators turn them into Claude Code skills, a Codex AGENTS.md and a prompt bundle.
 */
import { OBJECT_TYPES, type ObjectType } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export * from "./generate.js";
export * from "./router.js";

export const SKILLS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

export const SKILL_NAMES = [
  "make-flashcards",
  "make-vocab",
  "make-mindmap",
  "make-sheet",
  "make-quiz",
  "make-animation",
  "make-occlusion",
  "make-math",
  "make-progressive-cloze",
  "make-concept-sort",
  "make-sentence-builder",
  "make-memory-palace",
  "edit-object",
  "practice-weak-spots",
  "explain-mistake",
  "ingest-source",
] as const;
export type SkillName = (typeof SKILL_NAMES)[number];

export interface SkillExample {
  file: string;
  tool: string;
  input: Record<string, unknown>;
}

export interface Skill {
  name: SkillName;
  /** Learning-mode plugin whose namespaced tools the skill uses (from `plugin:` frontmatter). */
  plugin?: string;
  /** ≤ 30 words, says WHEN to use the skill. */
  description: string;
  keywords: string[];
  objectType?: ObjectType;
  /** Markdown body without frontmatter. */
  body: string;
  examples: SkillExample[];
}

/** Minimal `key: value` frontmatter parser; our skill files use nothing fancier. */
export function parseFrontmatter(src: string): { data: Record<string, string>; body: string } {
  const text = src.replace(/\r\n?/g, "\n");
  const m = /^---\n([\s\S]*?)\n---\n?/.exec(text);
  if (!m?.[1]) return { data: {}, body: text };
  const data: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv?.[1] && kv[2] !== undefined) data[kv[1]] = kv[2].trim();
  }
  return { data, body: text.slice(m[0].length).trim() };
}

export function wordCount(s: string): number {
  return s.split(/\s+/).filter(Boolean).length;
}

function loadExamples(dir: string): SkillExample[] {
  const exDir = path.join(dir, "examples");
  if (!fs.existsSync(exDir)) return [];
  return fs
    .readdirSync(exDir)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((file) => {
      const raw = JSON.parse(fs.readFileSync(path.join(exDir, file), "utf8")) as {
        tool?: unknown;
        input?: unknown;
      };
      if (typeof raw.tool !== "string" || !raw.input || typeof raw.input !== "object") {
        throw new Error(`${path.basename(dir)}/examples/${file}: needs {"tool","input"}`);
      }
      return { file, tool: raw.tool, input: raw.input as Record<string, unknown> };
    });
}

export function loadSkill(name: SkillName, root = SKILLS_DIR): Skill {
  const dir = path.join(root, name);
  const { data, body } = parseFrontmatter(fs.readFileSync(path.join(dir, "skill.md"), "utf8"));
  if (data.name !== name) throw new Error(`${name}/skill.md: frontmatter name must be "${name}"`);
  const description = data.description ?? "";
  if (!description) throw new Error(`${name}/skill.md: description missing`);
  const objectType = data.objectType;
  if (objectType !== undefined && !(OBJECT_TYPES as readonly string[]).includes(objectType)) {
    throw new Error(`${name}/skill.md: unknown objectType "${objectType}"`);
  }
  return {
    name,
    description,
    keywords: (data.keywords ?? "")
      .split(",")
      .map((k) => k.trim().toLowerCase())
      .filter(Boolean),
    ...(objectType ? { objectType: objectType as ObjectType } : {}),
    ...(data.plugin ? { plugin: data.plugin } : {}),
    body,
    examples: loadExamples(dir),
  };
}

let cache: Skill[] | null = null;

/** All skills in SKILL_NAMES order. Cached; pass `fresh` to re-read from disk. */
export function loadSkills(fresh = false): Skill[] {
  if (!cache || fresh) cache = SKILL_NAMES.map((n) => loadSkill(n));
  return cache;
}

export function getSkill(name: string): Skill | undefined {
  return loadSkills().find((s) => s.name === name);
}
