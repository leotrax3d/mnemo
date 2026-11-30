import { GRADES, OBJECT_TYPES, SKILL_NAMES_FOR_EVALS } from "./shared.js";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";

const Range = z.strictObject({ min: z.number().int().min(0), max: z.number().int().min(0) });

export const ExpectSchema = z.strictObject({
  /** Every one of these tools must be called (names without the mcp__mnemo__ prefix). */
  requiredTools: z.array(z.string()).default([]),
  /** None of these may be called. */
  forbiddenTools: z.array(z.string()).default([]),
  /** New objects of `type`: at least one, total items within [min, max]. */
  creates: Range.extend({ type: z.enum(OBJECT_TYPES) }).optional(),
  maxNewObjects: z.number().int().min(0).optional(),
  /** Setup objects that must have been edited, with item counts in range afterwards. */
  edits: z.array(Range.extend({ id: z.string() })).default([]),
  /** Setup objects that must be untouched. */
  unchanged: z.array(z.string()).default([]),
  /** Minimum item count per card/question kind across new objects. */
  minKinds: z.record(z.string(), z.number().int()).optional(),
  /** Minimum share of new items with this field set (e.g. vocab example). */
  fieldRate: z.record(z.string(), z.number().min(0).max(1)).optional(),
  /** Exact values of top-level fields on the new object. */
  objectFields: z.record(z.string(), z.unknown()).optional(),
  /** New objects of a learning-mode plugin: at least one, `data[items]` lengths within [min, max]. */
  pluginCreates: Range.extend({
    plugin: z.string().regex(/^@mnemo\/[a-z_]+$/),
    items: z.string().regex(/^[a-zA-Z]+$/),
  }).optional(),
  mindmap: z
    .strictObject({
      id: z.string(),
      parents: z.record(z.string(), z.string()).default({}),
      labels: z.record(z.string(), z.string()).default({}),
    })
    .optional(),
  /** New objects must cite the fixture source in sourceRefs. */
  citesSource: z.boolean().default(false),
  /** Lowest lint score among new and edited objects. */
  minLint: z.number().min(0).max(100).optional(),
  maxToolErrors: z.number().int().min(0).default(2),
  /** Uncached input + output tokens (what a provider without caching would bill). */
  maxTokens: z.number().int().optional(),
  /** Case-insensitive substrings of the final reply. */
  replyIncludes: z.array(z.string()).default([]),
});
export type Expect = z.infer<typeof ExpectSchema>;

/** Learning-mode plugins an eval may install; build them first (`pnpm -r --filter "./packages/*-plugin" build`). */
export const PLUGIN_PACKAGES = [
  "fade-text-plugin",
  "concept-sort-plugin",
  "sentence-builder-plugin",
  "memory-palace-plugin",
] as const;

export const CaseSchema = z
  .strictObject({
    id: z.string().regex(/^[a-z0-9-]+$/),
    skill: z.enum(SKILL_NAMES_FOR_EVALS),
    /** Free text, as typed by the user. `{{source}}` is replaced by the fixture's source id. */
    prompt: z.string().optional(),
    /** A UI action: rendered through the MCP prompt of that name. */
    mcpPrompt: z
      .strictObject({ name: z.string(), args: z.record(z.string(), z.string()).default({}) })
      .optional(),
    /** File in evals/fixtures, imported as a Markdown source. */
    fixture: z.string().optional(),
    /** Reference plugin packages (folder names under packages/) installed before the run. */
    plugins: z.array(z.enum(PLUGIN_PACKAGES)).default([]),
    /** Objects created before the run (fixed ids, so prompts can refer to them). */
    setup: z.array(z.looseObject({ id: z.string(), type: z.enum(OBJECT_TYPES) })).default([]),
    /** Who wrote the setup objects. User-authored items make agent edits wait for review. */
    setupAuthor: z.enum(["agent", "user"]).default("agent"),
    reviews: z
      .array(
        z.strictObject({
          objectId: z.string(),
          itemId: z.string(),
          direction: z.enum(["fwd", "rev"]).default("fwd"),
          grades: z.array(z.enum(GRADES)),
        }),
      )
      .default([]),
    expect: ExpectSchema,
  })
  .refine(
    (c) => Boolean(c.prompt) !== Boolean(c.mcpPrompt),
    "set exactly one of prompt, mcpPrompt",
  );
export type EvalCase = z.infer<typeof CaseSchema>;

export const EVALS_DIR = path.resolve(import.meta.dirname, "..");
export const CASES_DIR = path.join(EVALS_DIR, "cases");
export const FIXTURES_DIR = path.join(EVALS_DIR, "fixtures");
export const REPORTS_DIR = path.join(EVALS_DIR, "reports");

export function loadCases(filter?: string): EvalCase[] {
  return fs
    .readdirSync(CASES_DIR)
    .filter((f) => f.endsWith(".json"))
    .sort()
    .map((f) => {
      const res = CaseSchema.safeParse(
        JSON.parse(fs.readFileSync(path.join(CASES_DIR, f), "utf8")),
      );
      if (!res.success) throw new Error(`${f}: ${res.error.issues[0]?.message ?? "invalid"}`);
      return res.data;
    })
    .filter((c) => !filter || c.id.includes(filter));
}
