import type * as Esbuild from "../../../packages/timeline-plugin/node_modules/esbuild";
import { randomUUID } from "node:crypto";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { loadSkills } from "@mnemo/skills";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { createContext, type AppContext } from "./context.js";
import { tempDir, testClock } from "./test-utils.js";

/**
 * Integration contract for the reference learning-mode plugins: each is built from source,
 * installed into a data root, created through its tool, graded through the render route,
 * and must store only item outcomes (never raw answers).
 */
interface Mode {
  folder: string;
  example: string;
  /** A graded action whose answers are partly wrong and include a private marker. */
  attempt: { state: unknown; action: string; fields: Record<string, string> };
  outcomes: { id: string; correct: boolean }[];
  /** Whether the plugin ships a spaced-review adapter. */
  reviews: boolean;
}

const SECRET = "zz-private-answer";
const modes: Mode[] = [
  {
    folder: "fade-text",
    reviews: true,
    example: "create-from-passage.json",
    attempt: {
      state: { pass: 1 },
      action: "grade",
      fields: { answer_light: "Sunlight", answer_sugar: SECRET },
    },
    outcomes: [
      { id: "light", correct: true },
      { id: "sugar", correct: false },
    ],
  },
  {
    folder: "concept-sort",
    reviews: true,
    example: "create-from-cell-notes.json",
    attempt: {
      state: {
        assignments: { wall: "protect", chloro: "energy", membrane: "energy", mito: "energy" },
      },
      action: "check",
      fields: { note: SECRET },
    },
    outcomes: [
      { id: "chloro", correct: true },
      { id: "membrane", correct: false },
      { id: "mito", correct: true },
      { id: "wall", correct: true },
    ],
  },
  {
    folder: "sentence-builder",
    reviews: true,
    example: "create-subject-verb.json",
    attempt: {
      state: { order: ["the-first", "cat", "see", "the-second", "dog", "period"] },
      action: "check",
      fields: { note: SECRET },
    },
    outcomes: [{ id: "sentence", correct: false }],
  },
  {
    folder: "memory-palace",
    reviews: true,
    example: "create-planets.json",
    attempt: { state: { index: 0 }, action: "check:mercury", fields: { answer: SECRET } },
    outcomes: [{ id: "mercury", correct: false }],
  },
];

const packagesRoot = new URL("../../../packages/", import.meta.url);
const esbuild = createRequire(new URL("timeline-plugin/package.json", packagesRoot))(
  "esbuild",
) as typeof Esbuild;
const root = tempDir();
const clock = testClock("2026-11-29T10:00:00.000Z");
let ctx: AppContext;
let app: ReturnType<typeof buildApp>;

function manifestOf(folder: string): { name: string } {
  return JSON.parse(
    fs.readFileSync(new URL(`${folder}-plugin/mnemo.plugin.json`, packagesRoot), "utf8"),
  ) as { name: string };
}

beforeAll(async () => {
  for (const { folder } of modes) {
    const bundle = esbuild.buildSync({
      entryPoints: [fileURLToPath(new URL(`${folder}-plugin/src/plugin.ts`, packagesRoot))],
      bundle: true,
      platform: "neutral",
      format: "cjs",
      write: false,
    }).outputFiles[0]?.text;
    if (!bundle) throw new Error(`Expected a ${folder} bundle`);
    const directory = path.join(root, "plugins", folder);
    fs.mkdirSync(path.join(directory, "dist"), { recursive: true });
    fs.copyFileSync(
      new URL(`${folder}-plugin/mnemo.plugin.json`, packagesRoot),
      path.join(directory, "mnemo.plugin.json"),
    );
    fs.writeFileSync(path.join(directory, "dist", "plugin.cjs"), bundle);
  }
  ctx = await createContext({
    dataRoot: root,
    watch: false,
    now: clock.now,
    scheduler: { enableFuzz: false },
  });
  app = buildApp({ ctx });
});

afterAll(async () => {
  await app.close();
  await ctx.close();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

async function createObject(workspace: string, mode: Mode): Promise<{ name: string; id: string }> {
  const { name } = manifestOf(mode.folder);
  const tools = (await app.inject("/api/plugins/tools")).json<{ name: string }[]>();
  const short = name.split("/").at(-1)?.slice(0, 12) ?? "";
  const tool = tools.find((t) => t.name.startsWith(`plugin_${short}_create_`));
  if (!tool) throw new Error(`Missing create tool for ${name}`);
  const payload = JSON.parse(
    fs.readFileSync(
      new URL(`${mode.folder}-plugin/examples/${mode.example}`, packagesRoot),
      "utf8",
    ),
  ) as object;
  const created = await app.inject({
    method: "POST",
    url: `/api/workspaces/${workspace}/plugins/tools/${tool.name}`,
    payload,
  });
  expect(created.statusCode, created.body).toBe(200);
  const result = created.json<{ id: string; lint: unknown[] }>();
  expect(result.lint).toEqual([]);
  return { name, id: result.id };
}

describe("learning-mode plugins", () => {
  it("loads all four reference modes as active plugins", () => {
    const active = ctx.plugins
      .list()
      .filter((plugin) => plugin.status === "active")
      .map((plugin) => plugin.manifest?.name)
      .sort();
    expect(active).toEqual(modes.map(({ folder }) => manifestOf(folder).name).sort());
  });

  it("runs every plugin skill's gold examples through the real namespaced tools", async () => {
    const workspace = ctx.store.createWorkspace({ name: "Skill examples" }).id;
    const skills = loadSkills(true).filter((skill) => skill.plugin);
    expect(skills.map((skill) => skill.plugin).sort()).toEqual(
      modes.map(({ folder }) => manifestOf(folder).name).sort(),
    );
    for (const skill of skills) {
      const inline = JSON.parse(/```json\n(\{.*\})\n```/.exec(skill.body)?.[1] ?? "{}") as {
        tool: string;
        input: unknown;
      };
      for (const example of [...skill.examples, inline]) {
        expect(example.tool, skill.name).toMatch(/^plugin_\w+_create_[0-9a-f]{12}$/);
        const res = await app.inject({
          method: "POST",
          url: `/api/workspaces/${workspace}/plugins/tools/${example.tool}`,
          payload: example.input as object,
        });
        expect(res.statusCode, `${skill.name}: ${res.body}`).toBe(200);
        expect(res.json<{ lint: string[] }>().lint, skill.name).toEqual([]);
      }
      // Every tool the skill names must exist.
      const tools = new Set(
        (await app.inject("/api/plugins/tools")).json<{ name: string }[]>().map((t) => t.name),
      );
      for (const named of skill.body.match(/plugin_\w+_[0-9a-f]{12}/g) ?? [])
        expect(tools.has(named), `${skill.name}: ${named}`).toBe(true);
    }
  });

  it.each(modes)("$folder stores graded outcomes without raw answers", async (mode) => {
    const workspace = ctx.store.createWorkspace({ name: `Attempts ${mode.folder}` }).id;
    const { name, id } = await createObject(workspace, mode);
    const url = `/api/workspaces/${workspace}/plugins/${encodeURIComponent(name)}/objects/${id}/render`;
    const body = { ...mode.attempt, requestId: randomUUID() };
    const graded = await app.inject({ method: "POST", url, payload: body });
    expect(graded.statusCode, graded.body).toBe(200);
    // A retry of the same request is idempotent.
    expect((await app.inject({ method: "POST", url, payload: body })).statusCode).toBe(200);

    const rows = (await app.inject(`/api/workspaces/${workspace}/plugins/attempts`)).json<
      { plugin: string; objectId: string; correct: number; total: number; items: unknown }[]
    >();
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      plugin: name,
      objectId: id,
      correct: mode.outcomes.filter((item) => item.correct).length,
      total: mode.outcomes.length,
      items: mode.outcomes,
    });
    expect(JSON.stringify(rows)).not.toContain(SECRET);
  });

  it.each(modes)("$folder review items join the daily mix as plugin steps", async (mode) => {
    const workspace = ctx.store.createWorkspace({ name: `Mix ${mode.folder}` }).id;
    const { name, id } = await createObject(workspace, mode);
    const reviewUrl = `/api/workspaces/${workspace}/plugins/${encodeURIComponent(name)}/objects/${id}/review`;
    const due = (await app.inject(reviewUrl)).json<{ id: string }[]>();
    expect(due.length).toBeGreaterThan(0);
    // Unseen plugin items stay in the plugin view, like new core cards.
    const before = await app.inject(`/api/subjects/${workspace}/daily-mix`);
    expect(before.json()).toMatchObject({ steps: [] });
    const itemId = due[0]?.id ?? "";
    const graded = await app.inject({
      method: "POST",
      url: reviewUrl,
      payload: { itemId, grade: "good" },
    });
    expect(graded.statusCode, graded.body).toBe(200);
    clock.advance(30 * 86_400_000);
    const mix = await app.inject(`/api/subjects/${workspace}/daily-mix`);
    expect(mix.statusCode, mix.body).toBe(200);
    expect(mix.json<{ steps: unknown[] }>().steps).toEqual([
      expect.objectContaining({
        kind: "review",
        id: `plugin:${name}:${id}:${itemId}`,
        mode: name,
        plugin: name,
        objectId: id,
        itemId,
      }),
    ]);
  });

  it("orders plugin steps deterministically with core reviews by due date", async () => {
    const mode = modes[0];
    if (!mode) throw new Error("Expected a mode");
    const workspace = ctx.store.createWorkspace({ name: "Mixed order" }).id;
    const deck = ctx.store.createObject(workspace, {
      type: "deck",
      title: "Cells",
      cards: [{ kind: "basic", front: "Organelle for energy?", back: "Mitochondrion" }],
    });
    const card = deck.type === "deck" ? deck.cards[0]?.id : undefined;
    const coreGrade = await app.inject({
      method: "POST",
      url: `/api/workspaces/${workspace}/reviews`,
      payload: { objectId: deck.id, itemId: card, direction: "fwd", grade: "good" },
    });
    expect(coreGrade.statusCode, coreGrade.body).toBe(200);
    clock.advance(60_000);
    const { name, id } = await createObject(workspace, mode);
    const reviewUrl = `/api/workspaces/${workspace}/plugins/${encodeURIComponent(name)}/objects/${id}/review`;
    const itemId = (await app.inject(reviewUrl)).json<{ id: string }[]>()[0]?.id;
    await app.inject({ method: "POST", url: reviewUrl, payload: { itemId, grade: "good" } });
    clock.advance(60 * 86_400_000);
    const first = (await app.inject(`/api/subjects/${workspace}/daily-mix`)).json<{
      steps: { objectId: string; plugin?: string }[];
    }>();
    expect(first.steps.map((step) => step.plugin ?? "core")).toEqual(["core", name]);
    const second = (await app.inject(`/api/subjects/${workspace}/daily-mix`)).json();
    expect(second).toEqual(first);
  });

  it("reports plugin attempts in stats and repeated misses and lapses as weak items", async () => {
    const mode = modes.find(({ folder }) => folder === "sentence-builder");
    if (!mode) throw new Error("Expected sentence builder");
    const workspace = ctx.store.createWorkspace({ name: "Weak plugin" }).id;
    const { name, id } = await createObject(workspace, mode);
    const url = `/api/workspaces/${workspace}/plugins/${encodeURIComponent(name)}/objects/${id}/render`;
    const attempt = async () => {
      const res = await app.inject({
        method: "POST",
        url,
        payload: { ...mode.attempt, requestId: randomUUID() },
      });
      expect(res.statusCode, res.body).toBe(200);
    };
    await attempt();
    const weak = async () =>
      (await app.inject(`/api/workspaces/${workspace}/weak?limit=10`)).json<
        { plugin?: string; objectId: string; itemId: string; recentFails: number }[]
      >();
    // One miss is not yet repeated.
    expect(await weak()).toEqual([]);
    await attempt();
    expect(await weak()).toEqual([
      expect.objectContaining({ plugin: name, objectId: id, itemId: "sentence", recentFails: 2 }),
    ]);

    const stats = (await app.inject(`/api/workspaces/${workspace}/stats?days=7`)).json<{
      pluginAttempts: unknown[];
    }>();
    expect(stats.pluginAttempts).toEqual([{ plugin: name, attempts: 2, correct: 0, total: 2 }]);
    const overview = (await app.inject("/api/stats/overview")).json<{
      pluginAttempts: { plugin: string; attempts: number }[];
    }>();
    expect(overview.pluginAttempts).toContainEqual(
      expect.objectContaining({ plugin: name, attempts: expect.any(Number) as number }),
    );

    // Attempts age out after 30 days; a review lapse keeps the item weak.
    clock.advance(31 * 86_400_000);
    expect(await weak()).toEqual([]);
    expect(
      (await app.inject(`/api/workspaces/${workspace}/stats?days=7`)).json<{
        pluginAttempts: unknown[];
      }>().pluginAttempts,
    ).toEqual([]);
    const reviewUrl = url.replace(/render$/, "review");
    const grade = (grade: string) =>
      app.inject({ method: "POST", url: reviewUrl, payload: { itemId: "sentence", grade } });
    for (const next of ["good", "good", "again"]) {
      const res = await grade(next);
      expect(res.statusCode, res.body).toBe(200);
      clock.advance(60 * 86_400_000);
    }
    expect(await weak()).toEqual([
      expect.objectContaining({ plugin: name, itemId: "sentence", recentFails: 0 }),
    ]);
  });
});
