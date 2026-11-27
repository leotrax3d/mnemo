import {
  AddItemsBody,
  CreateWorkspaceBody,
  DueQuery,
  GlobalDueQuery,
  IdSchema,
  ImportTextSourceBody,
  IngestTextBody,
  IngestUrlBody,
  ListObjectsQuery,
  MAX_UPLOAD_BYTES,
  RemoveItemsBody,
  ReviewBody,
  SearchQuery,
  SourceChunkQuery,
  StatsQuery,
  TutorBody,
  UpdateItemsBody,
  UpdateWorkspaceBody,
  UploadQuery,
  ValidationError,
  WeakQuery,
} from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { syncAgentFiles } from "./agent-files.js";
import { registerAgentRoutes } from "./agents/routes.js";
import type { AppContext } from "./context.js";
import { parse } from "./http.js";
import { TutorService } from "./agents/tutor.js";
import { Readable } from "node:stream";

const WsParams = z.object({ wsId: IdSchema });
const ObjParams = z.object({ wsId: IdSchema, id: IdSchema });

/** All REST routes under /api plus the change-event WebSocket at /api/events. */
export function registerRoutes(api: FastifyInstance, ctx: AppContext): void {
  const { store, reviews, sources } = ctx;

  /* ---------------------------------------------------------- workspaces */

  api.get("/workspaces", () => store.listWorkspaces());

  api.post("/workspaces", (req, reply) => {
    const body = parse(CreateWorkspaceBody, req.body);
    const ws = store.createWorkspace(body);
    syncAgentFiles(store.workspaceDir(ws.id), (err) => req.log.warn({ err }, "agent files"));
    return reply.status(201).send(ws);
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

  /* ---------------------------------------------------------- sources */

  api.get("/workspaces/:wsId/sources", (req) => sources.list(parse(WsParams, req.params).wsId));

  api.post("/workspaces/:wsId/sources", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    return reply.status(201).send(sources.importText(wsId, parse(ImportTextSourceBody, req.body)));
  });

  /** Without `?chunk` an overview (one line per chunk), with it the chunk text. */
  api.get("/workspaces/:wsId/sources/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    const { chunk } = parse(SourceChunkQuery, req.query);
    return chunk === undefined ? sources.overview(wsId, id) : sources.chunk(wsId, id, chunk);
  });

  /* ---------------------------------------------------------- ingest */

  // Uploads are raw bytes (no multipart): `?name=` carries the file name.
  api.addContentTypeParser(
    "application/octet-stream",
    { parseAs: "buffer", bodyLimit: MAX_UPLOAD_BYTES },
    (_req, body, done) => done(null, body),
  );

  api.post("/workspaces/:wsId/ingest/upload", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    const q = parse(UploadQuery, req.query);
    if (!Buffer.isBuffer(req.body))
      throw new ValidationError("body: send the file as application/octet-stream");
    const job = ctx.ingest.upload(wsId, q.name, new Uint8Array(req.body), q.sessionId);
    return reply.status(202).send(job);
  });

  api.post("/workspaces/:wsId/ingest/url", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    const body = parse(IngestUrlBody, req.body);
    return reply.status(202).send(ctx.ingest.url(wsId, body.url, body.sessionId));
  });

  api.post("/workspaces/:wsId/ingest/text", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    const body = parse(IngestTextBody, req.body);
    return reply.status(202).send(ctx.ingest.text(wsId, body.text, body.title, body.sessionId));
  });

  api.get("/workspaces/:wsId/ingest", (req) => ctx.ingest.list(parse(WsParams, req.params).wsId));

  api.get("/workspaces/:wsId/ingest/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return ctx.ingest.get(wsId, id);
  });

  api.post("/workspaces/:wsId/ingest/:id/cancel", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return ctx.ingest.cancel(wsId, id);
  });

  /* ---------------------------------------------------------- reviews, stats, search */

  api.get("/workspaces/:wsId/weak", (req) => {
    const { wsId } = parse(WsParams, req.params);
    return reviews.weak(wsId, parse(WeakQuery, req.query).limit);
  });

  api.get("/workspaces/:wsId/objects/:id/srs", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return reviews.unitStates(wsId, id);
  });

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

  /** Due queue across all workspaces (items carry their workspaceId). */
  api.get("/due", (req) => reviews.globalDue(parse(GlobalDueQuery, req.query)));

  /** Stats page: streak, today, retention, 12-week heatmap, 7-day forecast, workspaces. */
  api.get("/stats/overview", (req) =>
    reviews.overview({ newLimit: parse(GlobalDueQuery, req.query).newLimit }),
  );

  /* ---------------------------------------------------------- tutor */

  const tutor = new TutorService({ store, sources, agents: ctx.agents });

  /** Streams NDJSON lines (`TutorStreamLine`); closing the request stops the provider. */
  api.post("/workspaces/:wsId/tutor", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    const body = parse(TutorBody, req.body);
    const message = tutor.prepare(wsId, body);
    const abort = new AbortController();
    reply.raw.on("close", () => {
      if (!reply.raw.writableFinished) abort.abort();
    });
    const lines = Readable.from(
      (async function* () {
        for await (const line of tutor.stream(message, body, abort.signal)) {
          yield `${JSON.stringify(line)}\n`;
        }
      })(),
    );
    return reply
      .header("content-type", "application/x-ndjson; charset=utf-8")
      .header("cache-control", "no-store")
      .send(lines);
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

  /* ---------------------------------------------------------- agents */

  registerAgentRoutes(api, ctx.agents);

  /* ---------------------------------------------------------- events */

  api.get("/events", { websocket: true }, (socket) => {
    const off = ctx.bus.on((event) => {
      if (socket.readyState === socket.OPEN) socket.send(JSON.stringify(event));
    });
    socket.on("close", off);
    socket.on("error", off);
    // Clients only listen; ignore anything they send.
    socket.on("message", () => undefined);
  });
}
