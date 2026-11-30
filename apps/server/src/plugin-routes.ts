import {
  GRADES,
  isDue,
  PLUGIN_RENDERER_MODULE,
  SrsStateSchema,
  ValidationError,
  type PluginView,
} from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "./context.js";
import { PluginAttempts, parseAttempt } from "./plugin-attempts.js";
import { parse } from "./http.js";

const view: z.ZodType<PluginView> = z.lazy(() =>
  z.union([
    z.string(),
    z.number(),
    z.null(),
    z.strictObject({
      type: z.enum([
        "section",
        "div",
        "p",
        "h2",
        "h3",
        "ol",
        "li",
        "strong",
        "span",
        "time",
        "button",
        "label",
        "input",
      ]),
      props: z.strictObject({
        text: z.string().optional(),
        action: z.string().optional(),
        name: z.string().optional(),
        value: z.string().optional(),
        dateTime: z.string().optional(),
        layout: z.enum(["row", "timeline"]).optional(),
        dragIndex: z.number().int().nonnegative().optional(),
        dropAction: z.string().optional(),
      }),
      children: z.array(view),
    }),
  ]),
);
const action = z.strictObject({
  state: z.json().optional(),
  action: z.string().min(1).max(200).optional(),
  fields: z.record(z.string(), z.string().max(1000)).optional(),
  requestId: z.uuid().optional(),
});
const reviewItems = z
  .array(
    z.strictObject({
      id: z.string().min(1).max(200),
      prompt: z.string().min(1),
      answer: z.string().min(1),
    }),
  )
  .max(1000);
const pluginParams = z.object({ name: z.string().min(1).max(80) });
const workspaceParams = z.object({ wsId: z.string().min(1) });
const scopeParams = workspaceParams.extend(pluginParams.shape);
const objectParams = scopeParams.extend({ id: z.uuid() });

export function registerPluginRoutes(api: FastifyInstance, ctx: AppContext): void {
  const { plugins, db, store } = ctx;
  const scheduler = ctx.scheduler;
  const attempts = new PluginAttempts(db);
  api.get("/plugins", () => plugins.list());
  api.put("/plugins/:name/permission", async (req, reply) => {
    if ((req.mnemoAuth && !req.mnemoAuth.local) || req.headers.authorization)
      return reply
        .code(403)
        .send({ error: "Approve plugin permissions in Settings on the server machine" });
    const { name } = parse(pluginParams, req.params);
    const { fingerprint, allowed } = parse(
      z.strictObject({
        fingerprint: z.string().regex(/^[a-f0-9]{64}$/),
        allowed: z.boolean(),
      }),
      req.body,
    );
    return plugins.decide(name, fingerprint, allowed);
  });
  api.get("/plugins/tools", () => plugins.tools());
  api.post("/workspaces/:wsId/plugins/tools/:tool", (req) => {
    const { wsId, tool } = parse(workspaceParams.extend({ tool: z.string() }), req.params);
    store.getWorkspace(wsId);
    return plugins.call(wsId, tool, req.body ?? {});
  });
  api.get("/plugins/:name/renderer.mjs", (req, reply) => {
    plugins.active(parse(pluginParams, req.params).name);
    return reply
      .type("text/javascript; charset=utf-8")
      .header("cache-control", "no-store")
      .header("x-content-type-options", "nosniff")
      .send(PLUGIN_RENDERER_MODULE);
  });
  api.get("/workspaces/:wsId/plugins/attempts", (req) => {
    const { wsId } = parse(workspaceParams, req.params);
    store.getWorkspace(wsId);
    const { limit } = parse(
      z.object({ limit: z.coerce.number().int().min(1).max(100).default(50) }),
      req.query,
    );
    return attempts.list(wsId, limit);
  });
  api.get("/workspaces/:wsId/plugins/:name/objects", (req) => {
    const { wsId, name } = parse(scopeParams, req.params);
    store.getWorkspace(wsId);
    return plugins.objects(wsId, name).map(({ id, title }) => ({ id, title }));
  });
  const base = "/workspaces/:wsId/plugins/:name/objects/:id";
  const objectFor = (params: unknown) => {
    const { wsId, name, id } = parse(objectParams, params);
    store.getWorkspace(wsId);
    return { wsId, name, id, object: plugins.get(wsId, name, id) };
  };

  api.post(`${base}/render`, async (req) => {
    const { wsId, name, id, object } = objectFor(req.params);
    const { state, action: event, fields, requestId } = parse(action, req.body);
    const pending: ReturnType<typeof parseAttempt>[] = [];
    const next = event
      ? await plugins.runAction(
          name,
          { object, state, action: event, fields: fields ?? {} },
          (raw) => {
            if (!requestId)
              throw new ValidationError("Provide a requestId to record a plugin attempt");
            if (pending.length) throw new ValidationError("Record at most one attempt per action");
            pending.push(parseAttempt(raw));
          },
        )
      : (state ?? null);
    const output = await plugins.run(name, "render", { object, state: next });
    checkViewSize(output);
    const { tree } = parse(z.object({ tree: view }), { tree: output });
    const features = plugins.active(name).description;
    if (requestId && pending[0]) {
      if (JSON.stringify(objectFor(req.params).object) !== JSON.stringify(object))
        throw new ValidationError("Plugin object changed. Reload it before submitting an attempt.");
      attempts.record(wsId, name, id, requestId, ctx.now(), pending[0]);
    }
    return {
      title: object.title,
      state: next,
      tree,
      review: features?.review,
      exporters: features?.exporters,
    };
  });
  api.get(`${base}/export/:format`, async (req, reply) => {
    const { name, object } = objectFor(req.params);
    const { format } = parse(
      z.object({ format: z.string().regex(/^[a-z][a-z0-9_]{0,30}$/) }),
      req.params,
    );
    const result = parse(z.string(), await plugins.run(name, "export", { object, format }));
    return reply
      .type("text/plain; charset=utf-8")
      .header("x-content-type-options", "nosniff")
      .header("content-disposition", `attachment; filename="${object.id}.${format}"`)
      .send(result);
  });
  const reviewFor = async (params: unknown) => {
    const info = objectFor(params);
    const items = parse(reviewItems, await plugins.run(info.name, "review", info.object));
    if (new Set(items.map((item) => item.id)).size !== items.length)
      throw new ValidationError("Duplicate plugin review item ID");
    // The adapter ran across an async boundary. Grade only the object that produced these items.
    if (JSON.stringify(objectFor(params).object) !== JSON.stringify(info.object))
      throw new ValidationError("Plugin object changed. Reload its review items.");
    return { ...info, items };
  };
  const saved = db
    .prepare(
      "SELECT state FROM plugin_reviews WHERE workspace_id = ? AND plugin = ? AND object_id = ? AND item_id = ?",
    )
    .pluck();
  const stateFor = (workspace: string, name: string, id: string, item: string, now: Date) => {
    const raw = saved.get(workspace, name, id, item);
    return typeof raw === "string" ? SrsStateSchema.parse(JSON.parse(raw)) : scheduler.initial(now);
  };
  api.get(`${base}/review`, async (req) => {
    const { wsId, name, id, items } = await reviewFor(req.params);
    const now = ctx.now();
    return items.filter((item) => isDue(stateFor(wsId, name, id, item.id, now), now));
  });
  api.post(`${base}/review`, async (req) => {
    const { wsId, name, id, items } = await reviewFor(req.params);
    const { itemId, grade } = parse(
      z.strictObject({ itemId: z.string(), grade: z.enum(GRADES) }),
      req.body,
    );
    if (!items.some((item) => item.id === itemId))
      throw new ValidationError("Unknown plugin review item");
    return db.transaction(() => {
      const now = ctx.now();
      const state = stateFor(wsId, name, id, itemId, now);
      if (!isDue(state, now)) throw new ValidationError("Plugin review item is no longer due");
      const next = scheduler.grade(state, grade, now).state;
      db.prepare("INSERT OR REPLACE INTO plugin_reviews VALUES (?, ?, ?, ?, ?)").run(
        wsId,
        name,
        id,
        itemId,
        JSON.stringify(next),
      );
      return next;
    })();
  });
}

function checkViewSize(tree: unknown): void {
  const pending = [{ node: tree, depth: 0 }];
  let count = 0;
  for (let item = pending.pop(); item; item = pending.pop()) {
    const { node, depth } = item;
    if (++count > 3000 || depth > 30) throw new ValidationError("Plugin view is too large");
    if (node && typeof node === "object" && "children" in node && Array.isArray(node.children)) {
      for (const child of node.children) pending.push({ node: child, depth: depth + 1 });
    }
  }
}
