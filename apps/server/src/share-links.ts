import { createHash, randomBytes } from "node:crypto";
import { ConflictError, IdSchema, NotFoundError, newId } from "@mnemo/core";
import { encodeMnemoArchive } from "@mnemo/export";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { TLSSocket } from "node:tls";
import { z } from "zod";
import { isLoopbackHost } from "./config.js";
import type { AppContext } from "./context.js";
import { parse } from "./http.js";

const TTL_MINUTES = 60;
const MAX_LINKS = 128;
const MAX_LINK_BYTES = 8 * 1024 * 1024;
const MAX_TOTAL_BYTES = 32 * 1024 * 1024;
const TOKEN_HEADER = "x-mnemo-share-token";
const TOKEN = /^[A-Za-z0-9_-]{43}$/;
const ObjectParams = z.object({ subjectId: IdSchema, objectId: IdSchema });
const RevokeParams = ObjectParams.extend({ linkId: IdSchema });
const CreateLink = z.strictObject({
  expiresInMinutes: z.number().int().min(1).max(1440).default(TTL_MINUTES),
});
const PluginParams = z.object({
  subjectId: IdSchema,
  name: z.string().min(1).max(80),
  id: z.uuid(),
});
const PluginRevokeParams = PluginParams.extend({ linkId: IdSchema });
/** Plugin data is opaque to Mnemo, so sharing it needs the same explicit consent as an archive. */
const CreatePluginLink = CreateLink.extend({ includeSourceMaterial: z.literal(true) });
const LINK_LIMITS = {
  archiveBytes: MAX_LINK_BYTES,
  entryBytes: MAX_LINK_BYTES,
  expandedBytes: MAX_LINK_BYTES,
};

interface Link {
  id: string;
  origin: string;
  subjectId: string;
  objectId: string;
  /** Set for a plugin object link; objectId is then the plugin object ID. */
  plugin?: string;
  expiresAt: number;
  archive: Uint8Array;
}

const hash = (token: string) => createHash("sha256").update(token).digest("hex");

export class ShareLinks {
  // Private to this process. A restart revokes every link; neither tokens nor archives go to disk.
  readonly #links = new Map<string, Link>();
  constructor(private readonly now: () => Date) {}

  #sweep(now: number) {
    for (const [key, link] of this.#links) {
      if (link.expiresAt <= now) this.#links.delete(key);
    }
  }

  create(input: Omit<Link, "id" | "expiresAt">, minutes: number) {
    const now = this.now().getTime();
    this.#sweep(now);
    const bytes = [...this.#links.values()].reduce(
      (total, link) => total + link.archive.byteLength,
      0,
    );
    if (this.#links.size >= MAX_LINKS || bytes + input.archive.byteLength > MAX_TOTAL_BYTES)
      throw new ConflictError("Too many active shares. Revoke a link or wait for one to expire.");
    const id = newId();
    const token = randomBytes(32).toString("base64url");
    const expiresAt = now + minutes * 60_000;
    this.#links.set(hash(token), { ...input, id, expiresAt });
    return {
      id,
      url: `${input.origin}/share#${token}`,
      expiresAt: new Date(expiresAt).toISOString(),
    };
  }

  read(token: string | string[] | undefined, origin: string) {
    if (typeof token !== "string" || !TOKEN.test(token))
      throw new NotFoundError("Share link unavailable");
    const now = this.now().getTime();
    this.#sweep(now);
    const link = this.#links.get(hash(token));
    if (!link || link.origin !== origin) throw new NotFoundError("Share link unavailable");
    return link;
  }

  revoke(subjectId: string, objectId?: string, id?: string): boolean {
    let removed = false;
    for (const [key, link] of this.#links) {
      if (
        link.subjectId === subjectId &&
        (objectId === undefined || link.objectId === objectId) &&
        (id === undefined || link.id === id)
      ) {
        this.#links.delete(key);
        removed = true;
      }
    }
    return removed;
  }
}

/** Forwarded HTTPS is expected only on the intentionally private remote proxy backend. */
function shareOrigin(req: FastifyRequest, remote: boolean): string | undefined {
  if (
    !remote ||
    (req.headers["x-forwarded-proto"] !== "https" &&
      !(req.socket instanceof TLSSocket && req.socket.encrypted))
  )
    return undefined;
  const host = req.headers.host;
  if (!host || !/^(?:[a-z0-9.-]+|\[[a-f0-9:]+\])(?::\d{1,5})?$/i.test(host)) return undefined;
  try {
    const url = new URL(`https://${host}`);
    return isLoopbackHost(url.hostname) ? undefined : url.origin;
  } catch {
    return undefined;
  }
}

function headers(reply: FastifyReply): FastifyReply {
  return reply
    .header("cache-control", "private, no-store, max-age=0")
    .header("referrer-policy", "no-referrer")
    .header("x-content-type-options", "nosniff")
    .header("x-frame-options", "DENY")
    .header("x-robots-tag", "noindex, nofollow, noarchive")
    .header("cross-origin-resource-policy", "same-origin");
}

export function registerShareManagement(
  api: FastifyInstance,
  ctx: AppContext,
  links: ShareLinks,
  remote: boolean,
) {
  /** Share management only works from the authenticated remote HTTPS session that will serve the link. */
  const sessionOrigin = (req: FastifyRequest) => {
    const origin = shareOrigin(req, remote);
    return origin && req.mnemoAuth?.session && req.headers.origin === origin ? origin : undefined;
  };
  const path = "/subjects/:subjectId/objects/:objectId/share-links";
  api.post(path, (req, reply) => {
    headers(reply);
    const origin = sessionOrigin(req);
    if (!origin)
      return reply
        .code(403)
        .send({ error: "Create share links from an authenticated remote HTTPS session" });
    const { subjectId, objectId } = parse(ObjectParams, req.params);
    const { expiresInMinutes } = parse(CreateLink, req.body);
    const object = ctx.store.getObject(subjectId, objectId);
    const archive = encodeMnemoArchive(
      { kind: "object", title: object.title, objects: [object] },
      { limits: LINK_LIMITS },
    );
    return reply
      .code(201)
      .send(links.create({ origin, subjectId, objectId, archive }, expiresInMinutes));
  });

  api.delete(`${path}/:linkId`, (req, reply) => {
    headers(reply);
    if (!sessionOrigin(req))
      return reply
        .code(403)
        .send({ error: "Revoke share links from an authenticated remote HTTPS session" });
    const { subjectId, objectId, linkId } = parse(RevokeParams, req.params);
    if (!links.revoke(subjectId, objectId, linkId))
      throw new NotFoundError("Share link unavailable");
    return reply.code(204).send();
  });

  const pluginPath = "/subjects/:subjectId/plugins/:name/objects/:id/share-links";
  api.post(pluginPath, async (req, reply) => {
    headers(reply);
    const origin = sessionOrigin(req);
    if (!origin)
      return reply
        .code(403)
        .send({ error: "Create share links from an authenticated remote HTTPS session" });
    const { subjectId, name, id } = parse(PluginParams, req.params);
    const { expiresInMinutes } = parse(CreatePluginLink, req.body);
    ctx.store.getWorkspace(subjectId);
    // Only the object's data and exact plugin version: no plugin files, permissions or reviews.
    const object = ctx.plugins.archiveObject(subjectId, name, id);
    await ctx.plugins.validateArchiveObject(object);
    const archive = encodeMnemoArchive(
      {
        kind: "object",
        title: object.title,
        objects: [],
        pluginObjects: [object],
        includeSourceMaterial: true,
      },
      { limits: LINK_LIMITS },
    );
    return reply
      .code(201)
      .send(
        links.create({ origin, subjectId, objectId: id, plugin: name, archive }, expiresInMinutes),
      );
  });

  api.delete(`${pluginPath}/:linkId`, (req, reply) => {
    headers(reply);
    if (!sessionOrigin(req))
      return reply
        .code(403)
        .send({ error: "Revoke share links from an authenticated remote HTTPS session" });
    const { subjectId, id, linkId } = parse(PluginRevokeParams, req.params);
    if (!links.revoke(subjectId, id, linkId)) throw new NotFoundError("Share link unavailable");
    return reply.code(204).send();
  });
}

const SCRIPT = `
const token = location.hash.slice(1);
const status = document.getElementById("status");
const button = document.getElementById("download");
if (!/^[A-Za-z0-9_-]{43}$/.test(token)) {
  status.textContent = "Share link unavailable.";
  button.disabled = true;
} else {
  button.addEventListener("click", async () => {
    button.disabled = true;
    status.textContent = "Preparing download…";
    try {
      const response = await fetch("/share/archive.mnemo", {
        headers: { "${TOKEN_HEADER}": token },
        credentials: "omit",
        referrerPolicy: "no-referrer",
        cache: "no-store",
        redirect: "error",
      });
      if (!response.ok) throw new Error();
      const url = URL.createObjectURL(await response.blob());
      const link = document.createElement("a");
      link.href = url;
      link.download = "mnemo-object.mnemo";
      document.body.append(link);
      link.click();
      link.remove();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      status.textContent = "Download started.";
    } catch {
      status.textContent = "Share link unavailable or expired.";
    } finally {
      button.disabled = false;
    }
  });
}
`;
const STYLE =
  "body{font:1rem system-ui,sans-serif;color:CanvasText;background:Canvas;color-scheme:light dark;margin:0}main{max-width:34rem;margin:12vh auto;padding:0 1.25rem}button{font:inherit;padding:.6rem 1rem}";
const cspHash = (content: string) =>
  `'sha256-${createHash("sha256").update(content).digest("base64")}'`;
const CSP = `default-src 'none'; script-src ${cspHash(SCRIPT)}; style-src ${cspHash(STYLE)}; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'`;
const LANDING = `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Shared Mnemo object</title><style>${STYLE}</style></head><body><main><h1>Shared Mnemo object</h1><p>Download the read-only archive, then import it into your own Mnemo subject.</p><button id="download" type="button">Download .mnemo</button><p id="status" role="status"></p></main><script>${SCRIPT}</script></body></html>`;

/** Exact public GET paths outside /api leave the normal auth and CSRF guards in place. */
export function registerSharePublic(
  app: FastifyInstance,
  ctx: AppContext,
  links: ShareLinks,
  remote: boolean,
) {
  app.get("/share", (req, reply) => {
    headers(reply);
    if (!shareOrigin(req, remote)) throw new NotFoundError("Share link unavailable");
    return reply
      .type("text/html; charset=utf-8")
      .header("content-security-policy", CSP)
      .send(LANDING);
  });
  app.get("/share/archive.mnemo", (req, reply) => {
    headers(reply);
    const origin = shareOrigin(req, remote);
    if (!origin) throw new NotFoundError("Share link unavailable");
    const link = links.read(req.headers[TOKEN_HEADER], origin);
    // A deleted object isn't shareable, even if a watcher notification has not arrived yet.
    if (link.plugin) {
      if (!ctx.plugins.findArchiveObject(link.subjectId, link.plugin, link.objectId))
        throw new NotFoundError("Share link unavailable");
    } else {
      try {
        ctx.store.getObject(link.subjectId, link.objectId);
      } catch (error) {
        if (!(error instanceof NotFoundError)) throw error;
        throw new NotFoundError("Share link unavailable");
      }
    }
    return reply
      .type("application/vnd.mnemo+zip")
      .header("content-disposition", 'attachment; filename="mnemo-object.mnemo"')
      .send(Buffer.from(link.archive));
  });
  const stop = ctx.bus.on((event) => {
    if (event.kind === "workspace.deleted") links.revoke(event.workspaceId);
    else if (event.kind === "object.deleted") links.revoke(event.workspaceId, event.objectId);
  });
  app.addHook("onClose", (_instance, done) => {
    stop();
    done();
  });
}
