import type { ApiError } from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "./storage/fs-utils.js";

/**
 * `<dataRoot>/api.json` tells local tools (mnemo-mcp, CLIs) where the running server listens and
 * which bearer token to send. The token survives restarts so long-lived agent sessions keep
 * working. Readable by the current OS user only (mode 0600 where the file system supports it).
 */
export const API_FILE = "api.json";

export const ApiInfoSchema = z.object({
  url: z.url(),
  token: z.string().min(32),
  pid: z.number().int().optional(),
});
export type ApiInfo = z.infer<typeof ApiInfoSchema>;

export function readApiInfo(dataRoot: string): ApiInfo | null {
  try {
    const res = ApiInfoSchema.safeParse(
      JSON.parse(fs.readFileSync(path.join(dataRoot, API_FILE), "utf8")),
    );
    return res.success ? res.data : null;
  } catch {
    return null;
  }
}

/** Existing token, or a fresh 256-bit one. */
export function loadOrCreateToken(dataRoot: string): string {
  return readApiInfo(dataRoot)?.token ?? crypto.randomBytes(32).toString("base64url");
}

export function writeApiInfo(dataRoot: string, info: ApiInfo): void {
  fs.mkdirSync(dataRoot, { recursive: true });
  const file = path.join(dataRoot, API_FILE);
  writeFileAtomic(file, `${JSON.stringify(info, null, 2)}\n`);
  try {
    fs.chmodSync(file, 0o600);
  } catch {
    // Windows / some network drives ignore POSIX modes; the data root is user-owned anyway.
  }
}

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

/**
 * A bearer token, when sent, must match. Browsers (the web UI) are covered by the loopback
 * Host/Origin guard instead; the token becomes mandatory for non-browser clients together with
 * LAN access (see docs/STATUS.md).
 */
export function installTokenCheck(app: FastifyInstance, token: string): void {
  app.addHook("onRequest", async (req, reply) => {
    const auth = req.headers.authorization;
    if (auth === undefined) return;
    const match = /^Bearer (.+)$/.exec(auth);
    if (!match?.[1] || !safeEqual(match[1], token)) {
      return reply.status(401).send({ error: "invalid API token" } satisfies ApiError);
    }
  });
}
