import Fastify, { type FastifyInstance } from "fastify";
import { OBJECT_TYPES } from "@mnemo/core";

export interface AppOptions {
  logger?: boolean;
}

export function buildApp(opts: AppOptions = {}): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false });

  app.get("/api/health", () => ({
    ok: true,
    name: "mnemo",
    objectTypes: OBJECT_TYPES,
  }));

  return app;
}
