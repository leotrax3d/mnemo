import {
  ConflictError,
  NotFoundError,
  ValidationError,
  formatZodError,
  type ApiError,
} from "@mnemo/core";
import type { FastifyError, FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import type { z } from "zod";
import { isLoopbackHost } from "./config.js";
import { PathTraversalError } from "./storage/fs-utils.js";

/** Parses a body/query/params object or throws a ValidationError with a one-line message. */
export function parse<T extends z.ZodType>(schema: T, input: unknown): z.output<T> {
  const res = schema.safeParse(input ?? {});
  if (!res.success) throw new ValidationError(formatZodError(res.error));
  return res.data;
}

function statusOf(err: unknown): number {
  if (err instanceof ValidationError) return 400;
  if (err instanceof PathTraversalError) return 400;
  if (err instanceof NotFoundError) return 404;
  if (err instanceof ConflictError) return 409;
  const code = (err as FastifyError).statusCode;
  return typeof code === "number" && code >= 400 && code < 500 ? code : 500;
}

export function installErrorHandler(app: FastifyInstance): void {
  app.setErrorHandler((err: unknown, req: FastifyRequest, reply: FastifyReply) => {
    const status = statusOf(err);
    if (status >= 500) req.log.error(err);
    const message =
      status >= 500 ? "internal error" : ((err as Error).message.split("\n")[0] ?? "");
    const body: ApiError = { error: message };
    return reply.status(status).send(body);
  });
  app.setNotFoundHandler((req, reply) => {
    const body: ApiError = { error: `route ${req.method} ${req.url.split("?")[0]} not found` };
    return reply.status(404).send(body);
  });
}

function hostnameOf(hostHeader: string): string {
  if (hostHeader.startsWith("[")) return hostHeader.slice(0, hostHeader.indexOf("]") + 1);
  return hostHeader.split(":")[0] ?? "";
}

/**
 * While bound to loopback, only accept loopback Host headers (blocks DNS rebinding) and reject
 * cross-site Origins (blocks other web pages driving the API or the WebSocket).
 */
export function installLoopbackGuard(app: FastifyInstance): void {
  app.addHook("onRequest", async (req, reply) => {
    const host = req.headers.host ?? "";
    if (!isLoopbackHost(hostnameOf(host))) {
      return reply.status(403).send({ error: "forbidden host" } satisfies ApiError);
    }
    const origin = req.headers.origin;
    if (origin !== undefined && !isLoopbackOrigin(origin)) {
      return reply.status(403).send({ error: "forbidden origin" } satisfies ApiError);
    }
  });
}

/** `null` (sandboxed iframes, file://) and unparsable origins are rejected. */
function isLoopbackOrigin(origin: string): boolean {
  try {
    return isLoopbackHost(new URL(origin).hostname);
  } catch {
    return false;
  }
}
