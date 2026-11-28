import { randomUUID } from "node:crypto";
import path from "node:path";
import type { BackupOverview } from "@mnemo/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import {
  BackupSettingsPatchSchema,
  readBackupSettings,
  writeBackupSettings,
} from "./backup-settings.js";
import type { AppContext } from "./context.js";
import { parse } from "./http.js";
import { isLocalRequest } from "./remote/auth.js";

const emptyBody = z.strictObject({});
const restoreParams = z.object({ id: z.string().min(1).max(100) });

function allowed(req: FastifyRequest): boolean {
  return isLocalRequest(req) && !req.headers.authorization;
}

function requireLocal(req: FastifyRequest): void {
  if (!allowed(req))
    throw Object.assign(new Error("Manage backups in Settings on the computer running Mnemo"), {
      statusCode: 403,
    });
}

export function registerBackupRoutes(api: FastifyInstance, ctx: AppContext): void {
  api.get("/backups", async (req): Promise<BackupOverview> => {
    if (!allowed(req)) return { local: false };
    return {
      local: true,
      settings: readBackupSettings(ctx.dataRoot),
      snapshots: await ctx.backups.list(),
    };
  });

  api.put("/backups/settings", (req) => {
    requireLocal(req);
    const body = parse(BackupSettingsPatchSchema, req.body);
    return writeBackupSettings(ctx.dataRoot, body);
  });

  api.post("/backups", async (req, reply) => {
    requireLocal(req);
    parse(emptyBody, req.body);
    const backup = await ctx.backups.create();
    return reply.status(201).send(backup);
  });

  api.post("/backups/:id/restore", async (req, reply) => {
    requireLocal(req);
    parse(emptyBody, req.body);
    const { id } = parse(restoreParams, req.params);
    const name = path.basename(ctx.dataRoot).slice(0, 100);
    const date = ctx.now().toISOString().slice(0, 10);
    const fresh = path.join(
      path.dirname(ctx.dataRoot),
      `${name}-restored-${date}-${randomUUID().slice(0, 8)}`,
    );
    const destination = await ctx.backups.restore(id, fresh);
    return reply.status(201).send({ destination });
  });
}
