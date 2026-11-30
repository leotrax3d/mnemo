import websocket from "@fastify/websocket";
import { OBJECT_TYPES } from "@mnemo/core";
import Fastify, { type FastifyInstance } from "fastify";
import { installTokenCheck } from "./api-token.js";
import { registerArchiveRoutes } from "./archive-routes.js";
import { registerBackupRoutes } from "./backup-routes.js";
import { registerDailyMixRoutes } from "./daily-mix-routes.js";
import type { AppContext } from "./context.js";
import { installErrorHandler, installLoopbackGuard } from "./http.js";
import {
  AuthService,
  installAuthGuard,
  registerAuthRoutes,
  type RemoteRuntime,
} from "./remote/auth.js";
import { RemoteStore } from "./remote/settings.js";
import { registerOperationRoutes } from "./operation-routes.js";
import { registerPluginArchiveRoutes } from "./plugin-archive-routes.js";
import { registerPluginRoutes } from "./plugin-routes.js";
import { registerRoutes } from "./routes.js";
import { registerSetupRoutes, type SetupOptions } from "./setup/routes.js";
import { serveWeb } from "./static.js";
import { registerSubjectRoutes } from "./subject-routes.js";
import { registerShareManagement, registerSharePublic, ShareLinks } from "./share-links.js";
import fs from "node:fs";
import path from "node:path";

export interface AppOptions {
  ctx: AppContext;
  logger?: boolean;
  /**
   * Listening on the network: install the login/CSRF guard instead of the loopback guard.
   * Off by default (loopback only).
   */
  remote?: boolean;
  /** Bearer token local tools send (see api-token.ts). */
  apiToken?: string;
  /** Built web app to serve at / (production; Vite serves it in development). */
  webDir?: string;
  /** Host and port shown in Settings → Remote access. */
  listen?: { host: string; port: number };
  auth?: AuthService;
  /** Setup wizard + Diagnostics. Default: config folder inside the data root (tests). */
  setup?: Partial<SetupOptions>;
}

function serverVersion(): string {
  try {
    const pkg = JSON.parse(
      fs.readFileSync(new URL("../package.json", import.meta.url), "utf8"),
    ) as { version?: string };
    return pkg.version ?? "0.0.0";
  } catch {
    return "0.0.0";
  }
}

export function buildApp(opts: AppOptions): FastifyInstance {
  const app = Fastify({ logger: opts.logger ?? false, bodyLimit: 5 * 1024 * 1024 });
  installErrorHandler(app);
  const auth =
    opts.auth ?? new AuthService({ db: opts.ctx.db, store: new RemoteStore(opts.ctx.dataRoot) });
  if (opts.apiToken) installTokenCheck(app, opts.apiToken);
  if (opts.remote) installAuthGuard(app, auth);
  else installLoopbackGuard(app);
  const runtime: RemoteRuntime = {
    active: Boolean(opts.remote),
    host: opts.listen?.host ?? "127.0.0.1",
    port: opts.listen?.port ?? 0,
  };

  const shareLinks = new ShareLinks(opts.ctx.now);
  registerSharePublic(app, opts.ctx, shareLinks, runtime.active);

  app.get("/api/health", () => ({
    ok: true,
    name: "mnemo",
    objectTypes: OBJECT_TYPES,
  }));

  void app.register(websocket, { options: { maxPayload: 64 * 1024 } });
  void app.register(
    (api, _opts, done) => {
      registerAuthRoutes(api, auth, runtime);
      registerRoutes(api, opts.ctx);
      registerSubjectRoutes(api, opts.ctx.store);
      registerPluginRoutes(api, opts.ctx);
      registerBackupRoutes(api, opts.ctx);
      registerArchiveRoutes(api, opts.ctx);
      registerPluginArchiveRoutes(api, opts.ctx);
      registerShareManagement(api, opts.ctx, shareLinks, runtime.active);
      registerOperationRoutes(api, opts.ctx.store);
      registerDailyMixRoutes(api, opts.ctx);
      registerSetupRoutes(api, opts.ctx, {
        homeDir: path.join(opts.ctx.dataRoot, ".mnemo-home"),
        dataRootFromEnv: false,
        port: opts.listen?.port ?? 0,
        version: serverVersion(),
        ...opts.setup,
      });
      done();
    },
    { prefix: "/api" },
  );
  if (opts.webDir) serveWeb(app, opts.webDir);

  return app;
}
