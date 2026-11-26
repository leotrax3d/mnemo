import {
  AddItemsBody,
  CreateWorkspaceBody,
  DueQuery,
  IdSchema,
  ListObjectsQuery,
  RemoveItemsBody,
  ReviewBody,
  SearchQuery,
  StatsQuery,
  UpdateItemsBody,
  UpdateWorkspaceBody,
  type ChangeEvent,
} from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import type { AppContext } from "./context.js";
import { parse } from "./http.js";

const WsParams = z.object({ wsId: IdSchema });
const ObjParams = z.object({ wsId: IdSchema, id: IdSchema });

/** All REST routes under /api plus the change-event WebSocket at /api/events. */
export function registerRoutes(api: FastifyInstance, ctx: AppContext): void {
  const { store, reviews } = ctx;

  /* ---------------------------------------------------------- workspaces */

  api.get("/workspaces", () => store.listWorkspaces());

  api.post("/workspaces", (req, reply) => {
    const body = parse(CreateWorkspaceBody, req.body);
    return reply.status(201).send(store.createWorkspace(body));
  });

  api.get("/workspaces/:wsId", (req) => store.getWorkspace(parse(WsParams, req.params).wsId));

  api.patch("/workspaces/:wsId", (req) => {
    const { wsId } = parse(WsParams, req.params);
    return store.updateWorkspace(wsId, parse(UpdateWorkspaceBody, req.body));
  });

  api.delete("/workspaces/:wsId", (req) => {
    store.deleteWorkspace(parse(WsParams, req.params).wsId);
    return { ok: true };
  });

  /* ---------------------------------------------------------- objects */

  api.get("/workspaces/:wsId/objects", (req) => {
    const { wsId } = parse(WsParams, req.params);
    return store.listObjects(wsId, parse(ListObjectsQuery, req.query).type);
  });

  api.post("/workspaces/:wsId/objects", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    return reply.status(201).send(store.createObject(wsId, req.body));
  });

  api.get("/workspaces/:wsId/objects/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return store.getObject(wsId, id);
  });

  api.put("/workspaces/:wsId/objects/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return store.replaceObject(wsId, id, req.body);
  });

  api.patch("/workspaces/:wsId/objects/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return store.patchObject(wsId, id, req.body);
  });

  api.delete("/workspaces/:wsId/objects/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    store.deleteObject(wsId, id);
    return { ok: true };
  });

  /* ---------------------------------------------------------- items */

  api.post("/workspaces/:wsId/objects/:id/items", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    const body = parse(AddItemsBody, req.body);
    return store.addItems(wsId, id, body.items, body.position);
  });

  api.patch("/workspaces/:wsId/objects/:id/items", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return store.updateItems(wsId, id, parse(UpdateItemsBody, req.body).items);
  });

  api.post("/workspaces/:wsId/objects/:id/items/remove", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return store.removeItems(wsId, id, parse(RemoveItemsBody, req.body).ids);
  });

  /* ---------------------------------------------------------- reviews, stats, search */

  api.get("/workspaces/:wsId/due", (req) => {
    const { wsId } = parse(WsParams, req.params);
    return reviews.due(wsId, parse(DueQuery, req.query));
  });

  api.post("/workspaces/:wsId/reviews", (req) => {
    const { wsId } = parse(WsParams, req.params);
    return reviews.record(wsId, parse(ReviewBody, req.body));
  });

  api.get("/workspaces/:wsId/stats", (req) => {
    const { wsId } = parse(WsParams, req.params);
    return reviews.stats(wsId, parse(StatsQuery, req.query).days);
  });

  api.get("/workspaces/:wsId/search", (req) => {
    const { wsId } = parse(WsParams, req.params);
    const { q, limit } = parse(SearchQuery, req.query);
    return store.search(q, { workspaceId: wsId, limit });
  });

  api.get("/search", (req) => {
    const { q, limit } = parse(SearchQuery, req.query);
    return store.search(q, { limit });
  });

  /* ---------------------------------------------------------- events */

  api.get("/events", { websocket: true }, (socket) => {
    const off = ctx.bus.on((event: ChangeEvent) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
    });
    socket.on("close", off);
    socket.on("error", off);
    // Clients only listen; ignore anything they send.
    socket.on("message", () => undefined);
  });
}
