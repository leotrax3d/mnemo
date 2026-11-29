/**
 * Remote access: password (argon2id) or one-time pairing codes → session cookie.
 *
 * - Requests from the machine Mnemo runs on (loopback socket, loopback Host, loopback or no
 *   Origin, no proxy headers) need no login, as before.
 * - Everything else under /api needs a valid session cookie or the API bearer token.
 *   The web app's static files and /api/auth/* stay open so the login page can load.
 * - Cookie: HttpOnly, SameSite=Strict, Path=/, 30 days, `Secure` when the request came over
 *   HTTPS (directly or via a proxy's `X-Forwarded-Proto: https`).
 * - CSRF: writes with a cookie must send `x-mnemo-csrf` (per-session token from
 *   /api/auth/status) and, when present, an Origin matching the Host. WebSocket upgrades must
 *   come from the same origin.
 * - Login and pairing are rate limited per client address (10 failures / 10 min).
 */
import {
  CSRF_HEADER,
  LoginBody,
  PairBody,
  UpdateRemoteBody,
  ValidationError,
  type ApiError,
  type AuthStatus,
  type PairingCode,
  type RemoteDevice,
  type RemoteSettingsDto,
} from "@mnemo/core";
import { hash as argonHash, verify as argonVerify } from "@node-rs/argon2";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import crypto from "node:crypto";
import { z } from "zod";
import { isLoopbackHost } from "../config.js";
import { parse } from "../http.js";
import type { Db } from "../storage/db.js";
import type { RemoteStore } from "./settings.js";

export const SESSION_COOKIE = "mnemo_session";
const SESSION_DAYS = 30;
const PAIRING_MINUTES = 10;
const FAIL_LIMIT = 10;
const FAIL_WINDOW_MS = 10 * 60_000;
/** Pairing alphabet without look-alikes (0/O, 1/I/L). */
const PAIR_ALPHABET = "ABCDEFGHJKMNPQRSTUVWXYZ23456789";

const sha256 = (s: string) => crypto.createHash("sha256").update(s).digest("hex");

function safeEqual(a: string, b: string): boolean {
  const ab = Buffer.from(a);
  const bb = Buffer.from(b);
  return ab.length === bb.length && crypto.timingSafeEqual(ab, bb);
}

interface SessionRow {
  id: string;
  csrf: string;
  label: string;
  created_at: string;
  last_seen: string;
  expires_at: string;
}

export interface Session {
  id: string;
  csrf: string;
}

export class AuthService {
  readonly #db: Db;
  readonly #store: RemoteStore;
  readonly #now: () => Date;
  readonly #pairing = new Map<string, number>();
  readonly #fails = new Map<string, number[]>();

  constructor(opts: { db: Db; store: RemoteStore; now?: () => Date }) {
    this.#db = opts.db;
    this.#store = opts.store;
    this.#now = opts.now ?? (() => new Date());
  }

  get store(): RemoteStore {
    return this.#store;
  }

  passwordSet(): boolean {
    return Boolean(this.#store.get().passwordHash);
  }

  /** Sets a new password and signs out every device. */
  async setPassword(password: string): Promise<void> {
    this.#store.update({ passwordHash: await argonHash(password) });
    this.revokeAll();
  }

  async checkPassword(password: string): Promise<boolean> {
    const h = this.#store.get().passwordHash;
    if (!h) return false;
    try {
      return await argonVerify(h, password);
    } catch {
      return false;
    }
  }

  /** True while `key` has too many recent failures. */
  limited(key: string): boolean {
    const now = this.#now().getTime();
    const recent = (this.#fails.get(key) ?? []).filter((t) => now - t < FAIL_WINDOW_MS);
    this.#fails.set(key, recent);
    return recent.length >= FAIL_LIMIT;
  }

  failed(key: string): void {
    const list = this.#fails.get(key) ?? [];
    list.push(this.#now().getTime());
    this.#fails.set(key, list);
  }

  createPairingCode(): PairingCode {
    const bytes = crypto.randomBytes(8);
    const code = [...bytes].map((b) => PAIR_ALPHABET[b % PAIR_ALPHABET.length]).join("");
    const expires = this.#now().getTime() + PAIRING_MINUTES * 60_000;
    this.#pairing.set(sha256(code), expires);
    return {
      code: `${code.slice(0, 4)}-${code.slice(4)}`,
      expiresAt: new Date(expires).toISOString(),
    };
  }

  /** One-time: a code works once and only until it expires. */
  redeemPairingCode(code: string): boolean {
    const key = sha256(code);
    const expires = this.#pairing.get(key);
    this.#pairing.delete(key);
    return expires !== undefined && expires > this.#now().getTime();
  }

  createSession(label: string): { token: string; session: Session } {
    const token = crypto.randomBytes(32).toString("base64url");
    const id = crypto.randomBytes(6).toString("base64url");
    const csrf = crypto.randomBytes(24).toString("base64url");
    const now = this.#now();
    const expires = new Date(now.getTime() + SESSION_DAYS * 86_400_000);
    this.#db
      .prepare("INSERT INTO auth_sessions VALUES (?, ?, ?, ?, ?, ?, ?)")
      .run(
        id,
        sha256(token),
        csrf,
        label.slice(0, 60),
        now.toISOString(),
        now.toISOString(),
        expires.toISOString(),
      );
    return { token, session: { id, csrf } };
  }

  /** The session for a cookie token, or null; refreshes `last_seen` at most once a minute. */
  session(token: string | undefined): Session | null {
    if (!token) return null;
    const row = this.#db
      .prepare("SELECT * FROM auth_sessions WHERE token_hash = ?")
      .get(sha256(token)) as SessionRow | undefined;
    if (!row) return null;
    const now = this.#now();
    if (row.expires_at <= now.toISOString()) {
      this.revoke(row.id);
      return null;
    }
    if (now.getTime() - new Date(row.last_seen).getTime() > 60_000)
      this.#db
        .prepare("UPDATE auth_sessions SET last_seen = ? WHERE id = ?")
        .run(now.toISOString(), row.id);
    return { id: row.id, csrf: row.csrf };
  }

  devices(currentId?: string): RemoteDevice[] {
    const rows = this.#db
      .prepare("SELECT * FROM auth_sessions WHERE expires_at > ? ORDER BY last_seen DESC")
      .all(this.#now().toISOString()) as SessionRow[];
    return rows.map((r) => ({
      id: r.id,
      label: r.label,
      createdAt: r.created_at,
      lastSeen: r.last_seen,
      current: r.id === currentId,
    }));
  }

  revoke(id: string): boolean {
    return this.#db.prepare("DELETE FROM auth_sessions WHERE id = ?").run(id).changes > 0;
  }

  revokeAll(): void {
    this.#db.prepare("DELETE FROM auth_sessions").run();
  }
}

/* ------------------------------------------------------------------ request helpers */

export function parseCookies(header: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  for (const part of (header ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i < 0) continue;
    const k = part.slice(0, i).trim();
    if (!k) continue;
    try {
      out[k] = decodeURIComponent(part.slice(i + 1).trim());
    } catch {
      // malformed value: ignore
    }
  }
  return out;
}

function isLoopbackAddress(addr: string | undefined): boolean {
  if (!addr) return false;
  return addr === "::1" || addr.startsWith("127.") || addr.startsWith("::ffff:127.");
}

function hostnameOf(hostHeader: string): string {
  if (hostHeader.startsWith("[")) return hostHeader.slice(0, hostHeader.indexOf("]") + 1);
  return hostHeader.split(":")[0] ?? "";
}

function originHost(origin: string): string | null {
  try {
    return new URL(origin).host;
  } catch {
    return null;
  }
}

/**
 * From this machine and not through a proxy. A local reverse proxy (Caddy, nginx) adds
 * X-Forwarded-For, so proxied requests count as remote and need a login.
 */
export function isLocalRequest(req: FastifyRequest): boolean {
  const h = req.headers;
  if (h["x-forwarded-for"] || h["forwarded"] || h["x-real-ip"]) return false;
  if (!isLoopbackAddress(req.socket.remoteAddress)) return false;
  if (!isLoopbackHost(hostnameOf(h.host ?? ""))) return false;
  const origin = h.origin;
  if (origin !== undefined) {
    try {
      if (!isLoopbackHost(new URL(origin).hostname)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

function isHttps(req: FastifyRequest): boolean {
  const proto = req.headers["x-forwarded-proto"];
  const first = (Array.isArray(proto) ? proto[0] : proto)?.split(",")[0]?.trim();
  return first === "https" || "encrypted" in req.socket;
}

function clientKey(req: FastifyRequest): string {
  return req.socket.remoteAddress ?? "unknown";
}

function setSessionCookie(reply: FastifyReply, req: FastifyRequest, token: string, maxAge: number) {
  const attrs = [
    `${SESSION_COOKIE}=${token}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Strict",
    `Max-Age=${maxAge}`,
  ];
  if (isHttps(req)) attrs.push("Secure");
  void reply.header("set-cookie", attrs.join("; "));
}

declare module "fastify" {
  interface FastifyRequest {
    mnemoAuth?: { local: boolean; session: Session | null; token: boolean };
  }
}

const OPEN_API = new Set([
  "/api/health",
  "/api/auth/status",
  "/api/auth/login",
  "/api/auth/pair",
  "/api/auth/logout",
]);
const SAFE_METHODS = new Set(["GET", "HEAD", "OPTIONS"]);

/**
 * Replaces the loopback guard when Mnemo listens on the network. Runs after the bearer-token
 * check, so a request that reaches it with an Authorization header has a valid token.
 */
export function installAuthGuard(app: FastifyInstance, auth: AuthService): void {
  app.addHook("onRequest", async (req, reply) => {
    const local = isLocalRequest(req);
    const token = req.headers.authorization !== undefined;
    const session =
      local || token ? null : auth.session(parseCookies(req.headers.cookie)[SESSION_COOKIE]);
    req.mnemoAuth = { local, session, token };
    if (local || token) return;
    const path = req.url.split("?")[0] ?? "";
    const deny = (status: number, error: string) =>
      reply.status(status).send({ error } satisfies ApiError);

    // Cross-site requests are never accepted from remote browsers.
    const origin = req.headers.origin;
    if (origin !== undefined && originHost(origin) !== req.headers.host)
      return deny(403, "forbidden origin");
    if (!path.startsWith("/api/") && path !== "/api") return; // the web app itself
    if (OPEN_API.has(path)) return;
    if (!session) return deny(401, "login required");
    if (!SAFE_METHODS.has(req.method)) {
      const sent = req.headers[CSRF_HEADER];
      if (typeof sent !== "string" || !safeEqual(sent, session.csrf))
        return deny(403, "missing or wrong CSRF token");
    }
  });
}

/* ------------------------------------------------------------------ routes */

function proxyHttpsUrls(req: FastifyRequest): string[] {
  if (!isHttps(req) || !req.headers.host) return [];
  try {
    const url = new URL(`https://${req.headers.host}`);
    return url.username || url.password || url.pathname !== "/" || url.search || url.hash
      ? []
      : [url.origin];
  } catch {
    return [];
  }
}

function deviceLabel(req: FastifyRequest, fallback: string): string {
  const ua = req.headers["user-agent"] ?? "";
  const os = /iPhone|iPad/.test(ua)
    ? "iPhone/iPad"
    : /Android/.test(ua)
      ? "Android"
      : /Mac OS X/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "";
  const browser = /Firefox\//.test(ua)
    ? "Firefox"
    : /Edg\//.test(ua)
      ? "Edge"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "";
  return [browser, os].filter(Boolean).join(" on ") || fallback;
}

const DeviceParams = z.object({ id: z.string().min(1).max(40) });

export interface RemoteRuntime {
  /** Listening on the network right now (auth guard installed). */
  active: boolean;
  host: string;
  port: number;
}

export function registerAuthRoutes(
  api: FastifyInstance,
  auth: AuthService,
  runtime: RemoteRuntime,
): void {
  const allowed = (req: FastifyRequest) => {
    const a = req.mnemoAuth;
    // Without the guard (loopback-only), the loopback guard already rejected everyone else.
    return !runtime.active || Boolean(a?.local || a?.token || a?.session);
  };
  const requireAccess = (req: FastifyRequest, reply: FastifyReply): boolean => {
    if (allowed(req)) return true;
    void reply.status(401).send({ error: "login required" } satisfies ApiError);
    return false;
  };

  api.get("/auth/status", (req): AuthStatus => {
    const a = req.mnemoAuth;
    const local = runtime.active ? Boolean(a?.local) : true;
    return {
      remote: runtime.active,
      local,
      authenticated: local || Boolean(a?.session || a?.token),
      ...(a?.session ? { csrf: a.session.csrf } : {}),
    };
  });

  const login = async (req: FastifyRequest, reply: FastifyReply, label: string) => {
    const { token, session } = auth.createSession(label);
    setSessionCookie(reply, req, token, 30 * 86_400);
    return { ok: true, csrf: session.csrf };
  };

  api.post("/auth/login", async (req, reply) => {
    const { password } = parse(LoginBody, req.body);
    const key = clientKey(req);
    if (auth.limited(key))
      return reply
        .status(429)
        .send({ error: "too many attempts; wait 10 minutes" } satisfies ApiError);
    if (!(await auth.checkPassword(password))) {
      auth.failed(key);
      return reply.status(401).send({ error: "wrong password" } satisfies ApiError);
    }
    return login(req, reply, deviceLabel(req, "Browser"));
  });

  api.post("/auth/pair", async (req, reply) => {
    const { code, label } = parse(PairBody, req.body);
    const key = clientKey(req);
    if (auth.limited(key))
      return reply
        .status(429)
        .send({ error: "too many attempts; wait 10 minutes" } satisfies ApiError);
    if (!auth.redeemPairingCode(code)) {
      auth.failed(key);
      return reply
        .status(401)
        .send({ error: "unknown or expired pairing code" } satisfies ApiError);
    }
    return login(req, reply, label || deviceLabel(req, "Paired device"));
  });

  api.post("/auth/logout", (req, reply) => {
    const s = req.mnemoAuth?.session;
    if (s) auth.revoke(s.id);
    setSessionCookie(reply, req, "", 0);
    return { ok: true };
  });

  const dto = (req: FastifyRequest): RemoteSettingsDto => {
    const saved = auth.store.get();
    return {
      enabled: saved.enabled,
      active: runtime.active,
      restartNeeded: saved.enabled,
      passwordSet: auth.passwordSet(),
      host: runtime.host,
      port: runtime.port,
      urls: runtime.active ? proxyHttpsUrls(req) : [],
      devices: auth.devices(req.mnemoAuth?.session?.id),
    };
  };

  api.get("/remote", (req, reply) => {
    if (!requireAccess(req, reply)) return;
    return dto(req);
  });

  api.put("/remote", async (req, reply) => {
    if (!requireAccess(req, reply)) return;
    const body = parse(UpdateRemoteBody, req.body);
    if (body.enabled === true)
      throw new ValidationError(
        "Use the managed HTTPS homeserver installer or an existing HTTPS proxy for remote access",
      );
    if (body.password) await auth.setPassword(body.password);
    if (body.enabled === false) auth.store.update({ enabled: false });
    return dto(req);
  });

  api.post("/remote/pairing", (req, reply) => {
    if (!requireAccess(req, reply)) return;
    return auth.createPairingCode();
  });

  api.delete("/remote/devices/:id", (req, reply) => {
    if (!requireAccess(req, reply)) return;
    const { id } = parse(DeviceParams, req.params);
    return { ok: auth.revoke(id) };
  });
}
