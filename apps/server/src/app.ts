import websocket from "@fastify/websocket";
import { OBJECT_TYPES } from "@mnemo/core";
import Fastify, { type FastifyInstance } from "fastify";
import { installTokenCheck } from "./api-token.js";
import type { AppContext } from "./context.js";
import { installErrorHandler, installLoopbackGuard } from "./http.js";
import { registerRoutes } from "./routes.js";

export interface AppOptions {
  ctx: AppContext;
  logger?: boolean;
  /** Enforce loopback Host/Origin. On by default; turned off only when LAN access is configured. */
  loopbackOnly?: boolean;
  /** Bearer token local tools send (see api-token.ts). */
  apiToken?: string;
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 5 * 1024 * 1024 });
  installErrorHandler(app);
  if (opts.loopbackOnly ?? true) installLoopbackGuard(app);
  if (opts.apiToken) installTokenCheck(app, opts.apiToken);

  app.get("/api/health", () => ({
    ok: true,
    name: "mnemo",
    objectTypes: OBJECT_TYPES,
  }));

  void app.register(websocket, { options: { maxPayload: 64 * 1024 } });
  void app.register(
    (api, _opts, done) => {
      registerRoutes(api, opts.ctx);
      done();
    },
    { prefix: "/api" },
  );

  return app;
}
