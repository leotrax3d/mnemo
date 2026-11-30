/**
 * Gold examples in packages/skills/<name>/examples must be valid tool calls, and examples of
 * create tools must be valid, lint-clean learning objects.
 */
import {
  LearningObjectSchema,
  fillItemIds,
  formatZodError,
  lintObject,
  type ObjectType,
} from "@mnemo/core";
import { loadSkills } from "@mnemo/skills";
import { describe, expect, it } from "vitest";
import { TOOLS, toSourceRefs } from "./tools.js";

const T = "2026-11-26T09:00:00.000Z";

/** "" when `input` is a valid call of `tool`, else the one-line error. */
function callError(tool: string, input: unknown): string {
  const def = TOOLS.find((t) => t.name === tool);
  if (!def) return `unknown tool ${tool}`;
  const parsed = def.input.safeParse(input);
  return parsed.success ? "" : formatZodError(parsed.error);
}

describe.each(loadSkills(true).map((s) => [s.name, s] as const))("%s examples", (_name, skill) => {
  it.each(skill.examples.map((e) => [e.file, e] as const))("%s", (_file, ex) => {
    // Plugin tools are namespaced per plugin; apps/server/src/learning-modes.test.ts runs them.
    if (ex.tool.startsWith("plugin_")) return;
    expect(callError(ex.tool, ex.input)).toBe("");

    const created = /^create_(\w+)$/.exec(ex.tool)?.[1] as ObjectType | undefined;
    if (!created) return;
    const body: Record<string, unknown> = { ...ex.input };
    delete body.validate_only;
    if (Array.isArray(body.sourceRefs)) body.sourceRefs = toSourceRefs(body.sourceRefs as string[]);
    if (created === "image_occlusion") {
      // The tool copies the source image into assets and stores the masks as proposals.
      delete body.sourceId;
      body.image = { asset: "gold.png" };
      body.masks = (body.masks as object[]).map((m) => ({ ...m, proposed: true }));
    }
    const res = LearningObjectSchema.safeParse({
      ...fillItemIds(created, { type: created, ...body }),
      id: "gold",
      createdAt: T,
      updatedAt: T,
    });
    expect(res.success ? "" : formatZodError(res.error)).toBe("");
    if (!res.success) return;
    const lint = lintObject(res.data, { expectSourceRefs: false });
    expect(lint.findings.map((f) => `${f.path}: ${f.message}`)).toEqual([]);
    expect(lint.score).toBe(100);
  });

  it("the example in skill.md is a valid call too", () => {
    const raw = /```json\n(\{.*\})\n```/.exec(skill.body)?.[1] ?? "{}";
    const ex = JSON.parse(raw) as { tool?: string; input?: unknown };
    if (ex.tool?.startsWith("plugin_")) return;
    expect(callError(ex.tool ?? "(missing)", ex.input)).toBe("");
  });
});
