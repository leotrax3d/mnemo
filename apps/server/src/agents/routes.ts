import {
  CreateSessionBody,
  IdSchema,
  ProvidersQuery,
  SendMessageBody,
  SessionParams,
  UpdateProviderSettingsBody,
  UpdateSessionBody,
} from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parse } from "../http.js";
import type { AgentService } from "./service.js";

const WsParams = z.object({ wsId: IdSchema });

/** Providers, settings and chat sessions under /api. Live output goes to /api/events. */
export function registerAgentRoutes(api: FastifyInstance, agents: AgentService): void {
  api.get("/providers", (req) =>
    agents.listProviders(parse(ProvidersQuery, req.query).refresh === "1"),
  );

  api.put("/providers/settings", (req) =>
    agents.updateSettings(parse(UpdateProviderSettingsBody, req.body)),
  );

  api.get("/workspaces/:wsId/sessions", (req) =>
    agents.listSessions(parse(WsParams, req.params).wsId),
  );

  api.post("/workspaces/:wsId/sessions", (req, reply) => {
    const { wsId } = parse(WsParams, req.params);
    return reply.status(201).send(agents.createSession(wsId, parse(CreateSessionBody, req.body)));
  });

  api.get("/workspaces/:wsId/sessions/:sid", (req) => {
    const { wsId, sid } = parse(SessionParams, req.params);
    return agents.getSession(wsId, sid);
  });

  api.patch("/workspaces/:wsId/sessions/:sid", (req) => {
    const { wsId, sid } = parse(SessionParams, req.params);
    return agents.updateSession(wsId, sid, parse(UpdateSessionBody, req.body));
  });

  api.delete("/workspaces/:wsId/sessions/:sid", async (req) => {
    const { wsId, sid } = parse(SessionParams, req.params);
    await agents.deleteSession(wsId, sid);
    return { ok: true };
  });

  api.post("/workspaces/:wsId/sessions/:sid/messages", async (req, reply) => {
    const { wsId, sid } = parse(SessionParams, req.params);
    return reply.status(202).send(await agents.send(wsId, sid, parse(SendMessageBody, req.body)));
  });

  api.post("/workspaces/:wsId/sessions/:sid/interrupt", async (req) => {
    const { wsId, sid } = parse(SessionParams, req.params);
    await agents.interrupt(wsId, sid);
    return { ok: true };
  });
}
