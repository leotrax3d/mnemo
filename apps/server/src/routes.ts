import {
  AddItemsBody,
  CreateExamBody,
  DismissConfusionBody,
  FeynmanBody,
  ReportConfusionBody,
  PutPlanBody,
  SubmitExamBody,
  CreateWorkspaceBody,
  DueQuery,
  GlobalDueQuery,
  IdSchema,
  ImportTextSourceBody,
  IngestTextBody,
  IngestUrlBody,
  PaletteQuery,
  ListObjectsQuery,
  MAX_UPLOAD_BYTES,
  MindmapNodeEditBody,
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
  type Deck,
  type PendingItemProposal,
  type PendingItemRemoval,
  type Vocab,
} from "@mnemo/core";
import { canExportPdf, exportApkg, exportPdf } from "@mnemo/export";
import type { FastifyInstance, FastifyReply } from "fastify";
import { z } from "zod";
import { syncAgentFiles } from "./agent-files.js";
import { registerAgentRoutes } from "./agents/routes.js";
import { registerItemRemovalProposalRoutes } from "./agents/item-removal-proposals.js";
import { decideProposal } from "./agents/proposal-policy.js";
import { AGENT_TURN_PROOF_HEADER } from "./agents/service.js";
import type { AppContext } from "./context.js";
import { parse } from "./http.js";
import { localDayStart } from "./reviews.js";
import { mergeWeakItems, pluginAttemptSummary, pluginWeakItems } from "./plugin-learning.js";
import { TutorService } from "./agents/tutor.js";
import { ConfusionService, FeynmanService } from "./learning-aids.js";
import fs from "node:fs";
import { Readable } from "node:stream";

const WsParams = z.object({ wsId: IdSchema });
const ObjParams = z.object({ wsId: IdSchema, id: IdSchema });
const AssetParams = z.object({ wsId: IdSchema, name: z.string().max(60) });
const AssetFromSourceBody = z.strictObject({ sourceId: IdSchema });
const ExportQuery = z.object({ format: z.enum(["pdf", "apkg"]) });

const CONTENT_TYPES = { pdf: "application/pdf", apkg: "application/octet-stream" } as const;

/** Download response; the file name is ASCII-safe with an RFC 5987 UTF-8 variant. */
function sendFile(
  reply: FastifyReply,
  bytes: Uint8Array,
  name: string,
  format: keyof typeof CONTENT_TYPES,
) {
  const clean = name.replace(/[\\/:*?"<>|\p{Cc}]+/gu, " ").trim() || `mnemo.${format}`;
  const ascii = clean.replace(/[^\x20-\x7e]/g, "_");
  return reply
    .header("content-type", CONTENT_TYPES[format])
    .header(
      "content-disposition",
      `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(clean)}`,
    )
    .header("cache-control", "no-store")
    .send(Buffer.from(bytes));
}

/** All REST routes under /api plus the change-event WebSocket at /api/events. */
export function registerRoutes(api: FastifyInstance, ctx: AppContext): void {
  const { store, reviews, sources } = ctx;
  const removalProposals = ctx.proposals;
  registerItemRemovalProposalRoutes(api, removalProposals);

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
    return reply
      .status(201)
      .send(
        store.createObject(
          wsId,
          req.body,
          ctx.agents.authorizedTurn(wsId, req.headers[AGENT_TURN_PROOF_HEADER]),
        ),
      );
  });

  api.get("/workspaces/:wsId/objects/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return store.getObject(wsId, id);
  });

  api.put("/workspaces/:wsId/objects/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return store.replaceObject(
      wsId,
      id,
      req.body,
      ctx.agents.authorizedTurn(wsId, req.headers[AGENT_TURN_PROOF_HEADER]),
    );
  });

  api.patch("/workspaces/:wsId/objects/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return store.patchObject(
      wsId,
      id,
      req.body,
      ctx.agents.authorizedTurn(wsId, req.headers[AGENT_TURN_PROOF_HEADER]),
    );
  });

  api.delete("/workspaces/:wsId/objects/:id", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    store.deleteObject(
      wsId,
      id,
      ctx.agents.authorizedTurn(wsId, req.headers[AGENT_TURN_PROOF_HEADER]),
    );
    return { ok: true };
  });

  /* ---------------------------------------------------------- items */

  const pending = (reply: FastifyReply, id: string, proposalId: string) =>
    reply
      .status(202)
      .send({ ok: true, status: "pending", id, proposalId } satisfies PendingItemProposal);

  api.post("/workspaces/:wsId/objects/:id/items", (req, reply) => {
    const { wsId, id } = parse(ObjParams, req.params);
    const body = parse(AddItemsBody, req.body);
    const turnId = ctx.agents.authorizedTurn(wsId, req.headers[AGENT_TURN_PROOF_HEADER]);
    if (turnId === undefined) return store.addItems(wsId, id, body.items, body.position);

    // Large agent additions wait for review, like large rewrites.
    const preview = store.previewItemAddition(wsId, id, body.items, body.position);
    const policy = decideProposal(
      {
        author: "agent",
        itemCount: preview.itemCount,
        includesDeletion: false,
        touchesUserAuthoredContent: false,
      },
      { autoApprove: ctx.agents.settings.get().autoApprove },
    );
    if (policy.action === "apply")
      return store.addItems(wsId, id, body.items, body.position, turnId);
    const proposalId = removalProposals.enqueue(
      wsId,
      id,
      turnId,
      {
        kind: "add-items",
        ids: preview.diff.map((change) => change.id),
        payload: {
          items: preview.items,
          ...(body.position !== undefined ? { position: body.position } : {}),
          diff: preview.diff,
        },
      },
      preview,
    );
    return pending(reply, id, proposalId);
  });

  api.post("/workspaces/:wsId/objects/:id/mindmap-node", (req, reply) => {
    const { wsId, id } = parse(ObjParams, req.params);
    const body = parse(MindmapNodeEditBody, req.body);
    const edit = Object.fromEntries(
      Object.entries(body).filter(([, value]) => value !== undefined),
    ) as typeof body;
    const turnId = ctx.agents.authorizedTurn(wsId, req.headers[AGENT_TURN_PROOF_HEADER]);
    if (turnId === undefined) return store.editMindmapNode(wsId, id, edit);

    // Renaming or moving a node the user wrote needs the user's approval.
    const preview = store.previewMindmapNodeEdit(wsId, id, edit);
    const policy = decideProposal(
      {
        author: "agent",
        itemCount: preview.itemCount,
        includesDeletion: false,
        touchesUserAuthoredContent: preview.touchesUserAuthoredContent,
      },
      { autoApprove: ctx.agents.settings.get().autoApprove },
    );
    if (policy.action === "apply") return store.editMindmapNode(wsId, id, edit, turnId);
    const proposalId = removalProposals.enqueue(
      wsId,
      id,
      turnId,
      { kind: "mindmap-node", ids: [edit.nodeId], payload: { edit, diff: preview.diff } },
      preview,
    );
    return pending(reply, id, proposalId);
  });

  api.patch("/workspaces/:wsId/objects/:id/items", (req, reply) => {
    const { wsId, id } = parse(ObjParams, req.params);
    const patches = parse(UpdateItemsBody, req.body).items;
    const turnId = ctx.agents.authorizedTurn(wsId, req.headers[AGENT_TURN_PROOF_HEADER]);
    if (turnId === undefined) return store.updateItems(wsId, id, patches);

    // Agent edits never silently overwrite the user's work or rewrite many items at once.
    const preview = store.previewItemUpdate(wsId, id, patches);
    const policy = decideProposal(
      {
        author: "agent",
        itemCount: preview.itemCount,
        includesDeletion: false,
        touchesUserAuthoredContent: preview.touchesUserAuthoredContent,
      },
      { autoApprove: ctx.agents.settings.get().autoApprove },
    );
    if (policy.action === "apply") return store.updateItems(wsId, id, patches, turnId);
    const proposalId = removalProposals.enqueue(
      wsId,
      id,
      turnId,
      {
        kind: "update-items",
        ids: preview.diff.map((change) => change.id),
        payload: { patches: [...patches], diff: preview.diff },
      },
      preview,
    );
    return reply
      .status(202)
      .send({ ok: true, status: "pending", id, proposalId } satisfies PendingItemProposal);
  });

  api.post("/workspaces/:wsId/objects/:id/items/remove", (req, reply) => {
    const { wsId, id } = parse(ObjParams, req.params);
    const { ids } = parse(RemoveItemsBody, req.body);
    const turnId = ctx.agents.authorizedTurn(wsId, req.headers[AGENT_TURN_PROOF_HEADER]);
    if (turnId === undefined) return store.removeItems(wsId, id, ids);

    const preview = store.previewItemRemoval(wsId, id, ids);
    const policy = decideProposal(
      {
        author: "agent",
        itemCount: preview.itemCount,
        includesDeletion: true,
        touchesUserAuthoredContent: false,
      },
      { autoApprove: ctx.agents.settings.get().autoApprove },
    );
    if (policy.action === "apply") return store.removeItems(wsId, id, ids, turnId);
    const proposalId = removalProposals.enqueue(wsId, id, turnId, ids, preview);
    return reply
      .status(202)
      .send({ ok: true, status: "pending", id, proposalId } satisfies PendingItemRemoval);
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

  /* ---------------------------------------------------------- assets (images) */

  api.post("/workspaces/:wsId/assets", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    if (!Buffer.isBuffer(req.body))
      throw new ValidationError("body: send the image as application/octet-stream");
    return reply.status(201).send(ctx.assets.save(wsId, new Uint8Array(req.body)));
  });

  api.post("/workspaces/:wsId/assets/from-source", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    const { sourceId } = parse(AssetFromSourceBody, req.body);
    return reply.status(201).send(ctx.assets.fromSource(wsId, sourceId));
  });

  api.get("/workspaces/:wsId/assets/:name", (req, reply) => {
    const { wsId, name } = parse(AssetParams, req.params);
    const file = ctx.assets.path(wsId, name);
    return reply
      .header("content-type", ctx.assets.contentType(name))
      .header("x-content-type-options", "nosniff")
      .header("cache-control", "private, max-age=31536000, immutable")
      .send(fs.createReadStream(file));
  });

  /* ---------------------------------------------------------- reviews, stats, search */

  api.get("/workspaces/:wsId/weak", (req) => {
    const { wsId } = parse(WsParams, req.params);
    const { limit } = parse(WeakQuery, req.query);
    return mergeWeakItems(reviews.weak(wsId, limit), pluginWeakItems(ctx, wsId, ctx.now()), limit);
  });

  api.get("/workspaces/:wsId/objects/:id/srs", (req) => {
    const { wsId, id } = parse(ObjParams, req.params);
    return reviews.unitStates(wsId, id);
  });

  /* ---------------------------------------------------------- export */

  /** One object as PDF (sheet, deck/vocab card sheets, mind map, quiz) or .apkg (deck, vocab). */
  api.get("/workspaces/:wsId/objects/:id/export", async (req, reply) => {
    const { wsId, id } = parse(ObjParams, req.params);
    const { format } = parse(ExportQuery, req.query);
    const obj = store.getObject(wsId, id);
    let bytes: Uint8Array;
    if (format === "apkg") {
      if (obj.type !== "deck" && obj.type !== "vocab")
        throw new ValidationError(`format: only decks and vocab export to Anki, not ${obj.type}`);
      bytes = exportApkg({
        objects: [obj],
        states: new Map([[obj.id, reviews.fullStates(wsId, obj.id)]]),
      }).bytes;
    } else {
      if (!canExportPdf(obj.type))
        throw new ValidationError(`format: PDF export isn't available for ${obj.type}`);
      bytes = await exportPdf(obj);
    }
    return sendFile(reply, bytes, `${obj.title}.${format}`, format);
  });

  /** Every deck and vocab list of a workspace in one .apkg (one Anki deck each). */
  api.get("/workspaces/:wsId/export.apkg", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    const ws = store.getWorkspace(wsId);
    const objects = store
      .listObjects(wsId)
      .filter((o) => o.type === "deck" || o.type === "vocab")
      .map((o) => store.getObject(wsId, o.id))
      .filter((o): o is Deck | Vocab => o.type === "deck" || o.type === "vocab");
    if (objects.length === 0) throw new ValidationError("this workspace has no decks or vocab");
    const { bytes } = exportApkg({
      objects,
      states: new Map(objects.map((o) => [o.id, reviews.fullStates(wsId, o.id)])),
    });
    return sendFile(reply, bytes, `${ws.name}.apkg`, "apkg");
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
    const { days } = parse(StatsQuery, req.query);
    const stats = reviews.stats(wsId, days);
    const since = localDayStart(ctx.now(), days - 1).toISOString();
    return { ...stats, pluginAttempts: pluginAttemptSummary(ctx, since, wsId) };
  });

  /** Due queue across all workspaces (items carry their workspaceId). */
  api.get("/due", (req) => reviews.globalDue(parse(GlobalDueQuery, req.query)));

  /** Stats page: streak, today, retention, 12-week heatmap, 7-day forecast, workspaces. */
  api.get("/stats/overview", (req) => ({
    ...reviews.overview({ newLimit: parse(GlobalDueQuery, req.query).newLimit }),
    plans: ctx.study.summaries(),
    exams: ctx.study.results(undefined, 10),
    pluginAttempts: pluginAttemptSummary(ctx, localDayStart(ctx.now(), 29).toISOString()),
  }));

  /* ---------------------------------------------------------- study plan + exams */

  api.get("/workspaces/:wsId/plan", (req) => {
    const { wsId } = parse(WsParams, req.params);
    store.getWorkspace(wsId);
    return { summary: ctx.study.summary(wsId) };
  });

  api.put("/workspaces/:wsId/plan", (req) => {
    const { wsId } = parse(WsParams, req.params);
    return ctx.study.putPlan(wsId, parse(PutPlanBody, req.body));
  });

  api.delete("/workspaces/:wsId/plan", (req) => {
    ctx.study.deletePlan(parse(WsParams, req.params).wsId);
    return { ok: true };
  });

  api.post("/workspaces/:wsId/exams", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    return reply.status(201).send(ctx.study.createExam(wsId, parse(CreateExamBody, req.body)));
  });

  api.post("/workspaces/:wsId/exams/results", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    return reply.status(201).send(ctx.study.submitExam(wsId, parse(SubmitExamBody, req.body)));
  });

  api.get("/workspaces/:wsId/exams/results", (req) =>
    ctx.study.results(parse(WsParams, req.params).wsId),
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

  /* ---------------------------------------------------------- confusions + Feynman */

  const confusions = new ConfusionService({ db: ctx.db, store, now: () => new Date() });
  const feynman = new FeynmanService({ store, sources, agents: ctx.agents });

  api.post("/workspaces/:wsId/confusions", (req) => {
    const { wsId } = parse(WsParams, req.params);
    return confusions.report(wsId, parse(ReportConfusionBody, req.body));
  });

  api.get("/workspaces/:wsId/confusions", (req) =>
    confusions.list(parse(WsParams, req.params).wsId),
  );

  api.post("/workspaces/:wsId/confusions/dismiss", (req) => {
    const { wsId } = parse(WsParams, req.params);
    const { a, b } = parse(DismissConfusionBody, req.body);
    confusions.dismiss(wsId, a, b);
    return { ok: true };
  });

  api.post("/workspaces/:wsId/feynman", async (req) => {
    const { wsId } = parse(WsParams, req.params);
    const abort = new AbortController();
    req.raw.on("close", () => {
      if (!req.raw.complete) abort.abort();
    });
    return feynman.check(wsId, parse(FeynmanBody, req.body), abort.signal);
  });

  api.get("/workspaces/:wsId/search", (req) => {
    const { wsId } = parse(WsParams, req.params);
    const { q, limit } = parse(SearchQuery, req.query);
    return store.search(q, { workspaceId: wsId, limit });
  });

  /** Command palette: objects, items and source chunks in one go. */
  api.get("/palette", (req) => {
    const { q, workspaceId, limit } = parse(PaletteQuery, req.query);
    const scope = { ...(workspaceId ? { workspaceId } : {}), limit };
    return {
      objects: store.search(q, scope),
      items: store.searchItems(q, scope),
      sources: sources.search(q, scope),
    };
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
