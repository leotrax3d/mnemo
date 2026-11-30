import type * as Esbuild from "../../../packages/timeline-plugin/node_modules/esbuild";
import { createRequire } from "node:module";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { createContext } from "./context.js";
import { runPlugin } from "./plugin-runtime.js";
import { tempDir } from "./test-utils.js";

const timelineRoot = new URL("../../../packages/timeline-plugin/", import.meta.url);
const requireTimeline = createRequire(new URL("package.json", timelineRoot));
const root = tempDir();
const contexts: { close(): Promise<void> }[] = [];

function install(folder: string, manifest: Record<string, unknown>, source: string) {
  const directory = path.join(root, "plugins", folder);
  fs.mkdirSync(path.join(directory, "dist"), { recursive: true });
  fs.writeFileSync(path.join(directory, "mnemo.plugin.json"), JSON.stringify(manifest));
  fs.writeFileSync(path.join(directory, "dist", "plugin.cjs"), source);
  return directory;
}

async function boot() {
  const ctx = await createContext({
    dataRoot: root,
    watch: false,
    scheduler: { enableFuzz: false },
  });
  const app = buildApp({ ctx });
  contexts.push({
    async close() {
      await app.close();
      await ctx.close();
    },
  });
  return { app, ctx };
}

function closeAll() {
  return Promise.all(
    contexts
      .splice(0)
      .reverse()
      .map((context) => context.close()),
  );
}

afterEach(async () => {
  vi.unstubAllGlobals();
  await closeAll();
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5 });
});

describe("plugins", () => {
  it("loads timeline tools, renders and grades them, and preserves data through uninstall", async () => {
    const { buildSync } = requireTimeline("esbuild") as typeof Esbuild;
    const bundle = buildSync({
      entryPoints: [fileURLToPath(new URL("src/plugin.ts", timelineRoot))],
      bundle: true,
      platform: "neutral",
      format: "cjs",
      write: false,
    }).outputFiles[0]?.text;
    if (!bundle) throw new Error("Expected a timeline bundle");
    const manifest = JSON.parse(
      fs.readFileSync(new URL("mnemo.plugin.json", timelineRoot), "utf8"),
    ) as Record<string, unknown>;
    const directory = install("node_modules/@mnemo/timeline", manifest, bundle);
    const { app, ctx } = await boot();
    const workspace = ctx.store.createWorkspace({ name: "History" });
    const other = ctx.store.createWorkspace({ name: "Other" });
    expect(ctx.plugins.list()).toMatchObject([{ status: "active" }]);
    const tools = (await app.inject("/api/plugins/tools")).json<{ name: string }[]>();
    const create = tools.find(({ name }) => name.includes("_create_"))?.name;
    expect(create).toBeDefined();
    const payload = {
      title: "Flight",
      events: [
        { id: "jet", title: "First jet flight", date: "1939-08" },
        { id: "wright", title: "First powered flight", date: "1903-12-17" },
      ],
    };
    const toolPath = `/api/workspaces/${workspace.id}/plugins/tools/${create}`;
    expect(
      (
        await app.inject({
          method: "POST",
          url: toolPath,
          payload: {
            ...payload,
            events: [{ id: "x", title: "Invalid leap day", date: "1900-02-29" }],
          },
        })
      ).statusCode,
    ).toBe(400);
    const created = await app.inject({ method: "POST", url: toolPath, payload });
    expect(created.statusCode, created.body).toBe(200);
    const id = created.json<{ id: string }>().id;
    const base = `/api/workspaces/${workspace.id}/plugins/%40mnemo%2Ftimeline/objects`;
    const archived = {
      ...ctx.plugins.get(workspace.id, "@mnemo/timeline", id),
      version: "1.0.0",
    };
    await expect(ctx.plugins.validateArchiveObject(archived)).resolves.toBeUndefined();
    await expect(
      ctx.plugins.validateArchiveObject({ ...archived, version: "2.0.0" }),
    ).rejects.toThrow(/requires @mnemo\/timeline version 2\.0\.0/);
    await expect(
      ctx.plugins.validateArchiveObject({ ...archived, data: { events: [] } }),
    ).rejects.toThrow(/rejected the archived object data/);
    const otherObjects = await app.inject(base.replace(workspace.id, other.id));
    expect(otherObjects.json()).toEqual([]);
    const render = (body: object) =>
      app.inject({ method: "POST", url: `${base}/${id}/render`, payload: body });
    const initial = await render({});
    expect(initial.statusCode, initial.body).toBe(200);
    expect(initial.body.indexOf("First powered flight")).toBeLessThan(
      initial.body.indexOf("First jet flight"),
    );
    const module = await app.inject("/api/plugins/%40mnemo%2Ftimeline/renderer.mjs");
    expect(module.headers["content-type"]).toContain("text/javascript");
    expect(module.body).toContain("createRenderer");

    expect(
      (await render({ action: "check", state: { mode: "order", order: ["jet", "wright"] } })).body,
    ).toContain("Some events are out of order");
    const moved = await render({
      action: "drop:0",
      state: { mode: "order", order: ["jet", "wright"] },
      fields: { from: "1" },
    });
    expect(moved.json().state.order).toEqual(["wright", "jet"]);
    expect((await render({ action: "check", state: moved.json().state })).body).toContain(
      "Correct.",
    );
    expect(
      (await render({ action: "guess", state: { mode: "date" }, fields: { date: "1903" } })).body,
    ).toContain("Expected 1903-12-17.");
    expect(
      (await render({ action: "guess", state: { mode: "date" }, fields: { date: "1903-12-17" } }))
        .body,
    ).toContain("Correct.");

    const reviewUrl = `${base}/${id}/review`;
    expect((await app.inject(reviewUrl)).json()).toHaveLength(2);
    const grade = await app.inject({
      method: "POST",
      url: reviewUrl,
      payload: { itemId: "wright", grade: "good" },
    });
    expect(grade.statusCode, grade.body).toBe(200);
    expect((await app.inject(reviewUrl)).json()).toHaveLength(1);
    expect((await app.inject(`${base}/${id}/export/json`)).json()).toMatchObject({
      id,
      title: payload.title,
    });

    await closeAll();
    const parked = path.join(root, "uninstalled");
    fs.renameSync(directory, parked);
    const uninstalled = await boot();
    expect((await uninstalled.app.inject("/api/plugins/tools")).json()).toEqual([]);
    expect((await uninstalled.app.inject(base)).statusCode).toBe(404);
    await expect(uninstalled.ctx.plugins.validateArchiveObject(archived)).rejects.toThrow(
      /unavailable/,
    );

    await closeAll();
    fs.renameSync(parked, directory);
    const reinstalled = await boot();
    expect((await reinstalled.app.inject(base)).json()).toEqual([{ id, title: payload.title }]);
    expect((await reinstalled.app.inject(reviewUrl)).json()).toHaveLength(1);
  });

  it("gates capabilities on an approval bound to the manifest and bundle", async () => {
    const manifest = {
      name: "fixture",
      version: "1.0.0",
      mnemoApi: "1.0.0",
      permissions: ["filesystem", "network"],
    };
    const source = `
      const input = { safeParse: (data) => ({ success: true, data }), toJSONSchema: () => ({ type: "object" }) };
      module.exports.default = {
        schema: input, renderer: () => null, tools: {
          read: { description: "Read fixture text", input,
            run: async (_, api) => [typeof require, typeof process, typeof fetch,
              api.files.readText("sample.txt"), await api.network.fetchText("https://example.test")] },
          escape: { description: "Read a parent directory", input, run: (_, api) => api.files.readText("../secret.txt") },
        },
      };
    `;
    const directory = install("fixture", manifest, source);
    install("incompatible", { ...manifest, name: "incompatible", mnemoApi: "9.0.0" }, source);
    fs.writeFileSync(path.join(directory, "sample.txt"), "fixture contents");
    fs.writeFileSync(path.join(root, "plugins", "secret.txt"), "outside file");
    vi.stubGlobal(
      "fetch",
      vi.fn(async () => new Response("network response")),
    );
    const { app, ctx } = await boot();
    const ws = ctx.store.createWorkspace({ name: "Permissions" });
    const getStatus = () => {
      const status = ctx.plugins.list().find(({ directory }) => directory === "fixture");
      if (!status) throw new Error("Expected permission fixture");
      return status;
    };
    expect(getStatus().status).toBe("pending");
    const archived = {
      id: "7d52d352-fda3-4143-9d73-d7fa4c49ee04",
      type: "fixture",
      version: "1.0.0",
      title: "Archived fixture",
      data: {},
    };
    await expect(ctx.plugins.validateArchiveObject(archived)).rejects.toThrow(/unavailable/);
    expect(ctx.plugins.list()).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ status: "error", directory: "incompatible" }),
      ]),
    );
    expect(ctx.plugins.tools()).toEqual([]);
    const decide = (allowed: boolean, fingerprint = getStatus().fingerprint) =>
      app.inject({
        method: "PUT",
        url: "/api/plugins/fixture/permission",
        payload: { allowed, fingerprint },
      });
    expect((await decide(true, "0".repeat(64))).statusCode).toBe(409);
    expect((await decide(false)).json().status).toBe("denied");
    expect((await decide(true)).json().status).toBe("active");
    await expect(ctx.plugins.validateArchiveObject(archived)).resolves.toBeUndefined();
    expect(fetch).not.toHaveBeenCalled();
    const run = async (name: string) => {
      const entry = ctx.plugins.tools().find((tool) => tool.name.includes(`_${name}_`));
      if (!entry) throw new Error("Expected plugin tool");
      return app.inject({
        method: "POST",
        url: `/api/workspaces/${ws.id}/plugins/tools/${entry.name}`,
        payload: {},
      });
    };
    const read = await run("read");
    expect(read.statusCode, read.body).toBe(200);
    expect(read.json()).toEqual([
      "undefined",
      "undefined",
      "undefined",
      "fixture contents",
      "network response",
    ]);
    expect((await run("escape")).statusCode).toBe(400);
    expect((await decide(false)).json().status).toBe("denied");
    expect(ctx.plugins.tools()).toEqual([]);
    await decide(true);
    await closeAll();
    const restarted = await boot();
    expect(
      restarted.ctx.plugins.list().find(({ directory }) => directory === "fixture")?.status,
    ).toBe("active");
    await closeAll();
    fs.appendFileSync(path.join(directory, "dist", "plugin.cjs"), "\n// changed build");
    const changed = await boot();
    expect(
      changed.ctx.plugins.list().find(({ directory }) => directory === "fixture")?.status,
    ).toBe("pending");
  });

  it("keeps ungranted capabilities absent even inside executed tools", async () => {
    const source = `const input = { safeParse: (data) => ({ success: true, data }) };
      module.exports.default = { schema: input, renderer: () => null, tools: {
        probe: { input, run: (_, api) => [typeof api.files, typeof api.network, typeof globalThis.process] },
      } };`;
    expect(
      await runPlugin(source, "tool", { name: "probe", args: {} }, [], () => {
        throw new Error("Unexpected bridge call");
      }),
    ).toEqual(["undefined", "undefined", "undefined"]);
  });
});
