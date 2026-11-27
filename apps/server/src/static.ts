/**
 * Serves the built web app (apps/web/dist) from the API server, so `mnemo` is one process on
 * one port. Unknown paths that look like app routes get index.html (SPA). Hashed assets are
 * cached for a year; index.html, the service worker and the manifest are always revalidated.
 */
import type { ApiError } from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";

const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".ico": "image/x-icon",
  ".woff2": "font/woff2",
  ".woff": "font/woff",
  ".ttf": "font/ttf",
  ".txt": "text/plain; charset=utf-8",
  ".wasm": "application/wasm",
};

export function serveWeb(app: FastifyInstance, webDir: string): void {
  const root = path.resolve(webDir);
  const index = path.join(root, "index.html");
  if (!fs.existsSync(index)) throw new Error(`No web build at ${root} (run pnpm build first).`);

  app.get("/*", async (req, reply) => {
    const urlPath = decodeURIComponent(req.url.split("?")[0] ?? "/");
    if (urlPath === "/api" || urlPath.startsWith("/api/"))
      return reply
        .status(404)
        .send({ error: `route ${req.method} ${urlPath} not found` } satisfies ApiError);
    const file = path.resolve(root, `.${urlPath}`);
    // Path traversal guard: only files inside the web build.
    const inside = file === root || file.startsWith(root + path.sep);
    const isFile = inside && fs.statSync(file, { throwIfNoEntry: false })?.isFile();
    const target = isFile ? file : index;
    // A missing asset (hashed file of an older build) is a 404, not the app shell.
    if (!isFile && path.extname(urlPath) && urlPath !== "/") return reply.status(404).send("");
    const ext = path.extname(target);
    const immutable = target.includes(`${path.sep}assets${path.sep}`);
    return reply
      .header("content-type", TYPES[ext] ?? "application/octet-stream")
      .header("cache-control", immutable ? "public, max-age=31536000, immutable" : "no-cache")
      .header("x-content-type-options", "nosniff")
      .send(fs.createReadStream(target));
  });
}
