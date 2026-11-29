import type { AuthStatus, PairingCode, RemoteSettingsDto } from "@mnemo/core";
import type { FastifyInstance, InjectOptions } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { tempDir, testContext } from "../test-utils.js";
import { AuthService, parseCookies } from "./auth.js";
import { RemoteStore } from "./settings.js";

const TOKEN = "t".repeat(43);
const PASSWORD = "correct horse battery";
const LAN = { remoteAddress: "192.168.1.50", headers: { host: "192.168.1.10:4321" } };

let ctx: Awaited<ReturnType<typeof testContext>>;
let apps: FastifyInstance[] = [];

beforeEach(async () => {
  ctx = await testContext();
});
afterEach(async () => {
  for (const a of apps) await a.close();
  apps = [];
  await ctx.cleanup();
});

async function make(remote: boolean, extra: { webDir?: string } = {}) {
  const auth = new AuthService({ db: ctx.db, store: new RemoteStore(ctx.dataRoot) });
  const app = buildApp({
    ctx,
    remote,
    apiToken: TOKEN,
    auth,
    listen: { host: remote ? "0.0.0.0" : "127.0.0.1", port: 4321 },
    ...extra,
  });
  await app.ready();
  apps.push(app);
  return { app, auth };
}

function lan(opts: InjectOptions & { cookie?: string; csrf?: string }): InjectOptions {
  const { cookie, csrf, headers, ...rest } = opts;
  return {
    ...rest,
    remoteAddress: LAN.remoteAddress,
    headers: {
      ...LAN.headers,
      ...(cookie ? { cookie } : {}),
      ...(csrf ? { "x-mnemo-csrf": csrf } : {}),
      ...headers,
    },
  };
}

function sessionCookie(setCookie: string | string[] | undefined): string {
  const raw = Array.isArray(setCookie) ? setCookie[0] : setCookie;
  const value = parseCookies(raw?.split(";")[0])["mnemo_session"];
  if (!value) throw new Error(`no session cookie in ${String(raw)}`);
  return `mnemo_session=${value}`;
}

describe("remote access settings (loopback only)", () => {
  it("rejects direct LAN activation while supporting passwords and clearing saved legacy mode", async () => {
    const { app, auth } = await make(false);
    const status = (await app.inject({ url: "/api/auth/status" })).json<AuthStatus>();
    expect(status).toEqual({ remote: false, local: true, authenticated: true });
    const off = (await app.inject({ url: "/api/remote" })).json<RemoteSettingsDto>();
    expect(off).toMatchObject({ enabled: false, active: false, passwordSet: false, devices: [] });

    const noPw = await app.inject({
      method: "PUT",
      url: "/api/remote",
      payload: { enabled: true },
    });
    expect(noPw.statusCode).toBe(400);
    expect(noPw.json().error).toMatch(/managed HTTPS/);
    const short = await app.inject({
      method: "PUT",
      url: "/api/remote",
      payload: { password: "short" },
    });
    expect(short.statusCode).toBe(400);

    const invalid = await app.inject({
      method: "PUT",
      url: "/api/remote",
      payload: { password: PASSWORD, enabled: true },
    });
    expect(invalid.statusCode).toBe(400);
    expect(auth.passwordSet()).toBe(false);
    auth.store.update({ enabled: true });
    const recovered = await app.inject({
      method: "PUT",
      url: "/api/remote",
      payload: { password: PASSWORD, enabled: false },
    });
    expect(recovered.json<RemoteSettingsDto>()).toMatchObject({
      enabled: false,
      active: false,
      restartNeeded: false,
      passwordSet: true,
      urls: [],
    });
    const saved = JSON.parse(fs.readFileSync(path.join(ctx.dataRoot, "remote.json"), "utf8")) as {
      passwordHash: string;
    };
    expect(saved.passwordHash).toMatch(/^\$argon2id\$/);
    expect(JSON.stringify(saved)).not.toContain(PASSWORD);
  });

  it("still rejects other hosts while loopback only", async () => {
    const { app } = await make(false);
    expect((await app.inject(lan({ url: "/api/workspaces" }))).statusCode).toBe(403);
  });
});

describe("remote access guard", () => {
  it("lets this machine in without a login, but not through a proxy", async () => {
    const { app } = await make(true);
    expect((await app.inject({ url: "/api/workspaces" })).statusCode).toBe(200);
    const proxied = await app.inject({
      url: "/api/workspaces",
      headers: { "x-forwarded-for": "203.0.113.9" },
    });
    expect(proxied.statusCode).toBe(401);
    // DNS rebinding: loopback socket but a foreign Host is not "local".
    const rebound = await app.inject({ url: "/api/workspaces", headers: { host: "evil.example" } });
    expect(rebound.statusCode).toBe(401);
  });

  it("requires a login from other devices, then a CSRF token for writes", async () => {
    const { app, auth } = await make(true);
    await auth.setPassword(PASSWORD);
    expect((await app.inject(lan({ url: "/api/workspaces" }))).statusCode).toBe(401);
    expect((await app.inject(lan({ url: "/api/health" }))).statusCode).toBe(200);
    expect((await app.inject(lan({ url: "/api/auth/status" }))).json<AuthStatus>()).toEqual({
      remote: true,
      local: false,
      authenticated: false,
    });

    const wrong = await app.inject(
      lan({ method: "POST", url: "/api/auth/login", payload: { password: "nope" } }),
    );
    expect(wrong.statusCode).toBe(401);

    const ok = await app.inject(
      lan({ method: "POST", url: "/api/auth/login", payload: { password: PASSWORD } }),
    );
    expect(ok.statusCode).toBe(200);
    const setCookie = String(ok.headers["set-cookie"]);
    expect(setCookie).toMatch(/HttpOnly/);
    expect(setCookie).toMatch(/SameSite=Strict/);
    expect(setCookie).not.toMatch(/Secure/);
    const cookie = sessionCookie(ok.headers["set-cookie"]);

    const status = (await app.inject(lan({ url: "/api/auth/status", cookie }))).json<AuthStatus>();
    expect(status).toMatchObject({ remote: true, local: false, authenticated: true });
    const csrf = status.csrf ?? "";
    expect(csrf.length).toBeGreaterThan(20);

    expect((await app.inject(lan({ url: "/api/workspaces", cookie }))).statusCode).toBe(200);
    const create = { method: "POST" as const, url: "/api/workspaces", payload: { name: "Remote" } };
    expect((await app.inject(lan({ ...create, cookie }))).statusCode).toBe(403);
    expect((await app.inject(lan({ ...create, cookie, csrf: "wrong" }))).statusCode).toBe(403);
    expect((await app.inject(lan({ ...create, cookie, csrf }))).statusCode).toBe(201);
    // Another site can't ride on the cookie.
    const cross = await app.inject(
      lan({ ...create, cookie, csrf, headers: { origin: "https://evil.example" } }),
    );
    expect(cross.statusCode).toBe(403);

    // Logout ends the session.
    await app.inject(lan({ method: "POST", url: "/api/auth/logout", cookie, csrf }));
    expect((await app.inject(lan({ url: "/api/workspaces", cookie }))).statusCode).toBe(401);
  });

  it("marks cookies Secure behind an HTTPS proxy and rate-limits guessing", async () => {
    const { app, auth } = await make(true);
    await auth.setPassword(PASSWORD);
    const https = await app.inject(
      lan({
        method: "POST",
        url: "/api/auth/login",
        payload: { password: PASSWORD },
        headers: { "x-forwarded-proto": "https" },
      }),
    );
    expect(String(https.headers["set-cookie"])).toMatch(/; Secure/);
    const cookie = sessionCookie(https.headers["set-cookie"]);
    expect(
      (await app.inject(lan({ url: "/api/remote", cookie }))).json<RemoteSettingsDto>().urls,
    ).toEqual([]);
    const external = await app.inject(
      lan({
        url: "/api/remote",
        cookie,
        headers: { host: "mnemo.example.com", "x-forwarded-proto": "https" },
      }),
    );
    expect(external.json<RemoteSettingsDto>().urls).toEqual(["https://mnemo.example.com"]);
    for (let i = 0; i < 10; i++)
      await app.inject(lan({ method: "POST", url: "/api/auth/login", payload: { password: "x" } }));
    const blocked = await app.inject(
      lan({ method: "POST", url: "/api/auth/login", payload: { password: PASSWORD } }),
    );
    expect(blocked.statusCode).toBe(429);
  });

  it("pairs a device with a one-time code and can sign it out", async () => {
    const { app } = await make(true);
    const { code } = (
      await app.inject({ method: "POST", url: "/api/remote/pairing" })
    ).json<PairingCode>();
    expect(code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const paired = await app.inject(
      lan({
        method: "POST",
        url: "/api/auth/pair",
        payload: { code: code.toLowerCase(), label: "Phone" },
      }),
    );
    expect(paired.statusCode).toBe(200);
    const cookie = sessionCookie(paired.headers["set-cookie"]);
    expect((await app.inject(lan({ url: "/api/workspaces", cookie }))).statusCode).toBe(200);
    // One-time.
    const again = await app.inject(
      lan({ method: "POST", url: "/api/auth/pair", payload: { code } }),
    );
    expect(again.statusCode).toBe(401);

    const settings = (await app.inject({ url: "/api/remote" })).json<RemoteSettingsDto>();
    expect(settings.active).toBe(true);
    expect(settings.devices).toHaveLength(1);
    expect(settings.devices[0]?.label).toBe("Phone");
    await app.inject({ method: "DELETE", url: `/api/remote/devices/${settings.devices[0]?.id}` });
    expect((await app.inject(lan({ url: "/api/workspaces", cookie }))).statusCode).toBe(401);
  });

  it("accepts the API bearer token from other machines", async () => {
    const { app } = await make(true);
    const ok = await app.inject(
      lan({ url: "/api/workspaces", headers: { authorization: `Bearer ${TOKEN}` } }),
    );
    expect(ok.statusCode).toBe(200);
    const bad = await app.inject(
      lan({ url: "/api/workspaces", headers: { authorization: "Bearer nope" } }),
    );
    expect(bad.statusCode).toBe(401);
  });
});

describe("web app serving", () => {
  it("serves the build, falls back to index.html for app routes and guards paths", async () => {
    const web = tempDir();
    fs.mkdirSync(path.join(web, "assets"));
    fs.writeFileSync(path.join(web, "index.html"), "<!doctype html><title>Mnemo</title>");
    fs.writeFileSync(path.join(web, "assets", "app-1a2b.js"), "console.log(1)");
    const { app } = await make(true, { webDir: web });
    // The login page must load for logged-out devices.
    const index = await app.inject(lan({ url: "/" }));
    expect(index.statusCode).toBe(200);
    expect(index.headers["content-type"]).toMatch(/text\/html/);
    expect(index.headers["cache-control"]).toBe("no-cache");
    expect((await app.inject(lan({ url: "/stats" }))).body).toContain("<title>Mnemo</title>");
    const js = await app.inject(lan({ url: "/assets/app-1a2b.js" }));
    expect(js.headers["content-type"]).toMatch(/javascript/);
    expect(js.headers["cache-control"]).toMatch(/immutable/);
    expect((await app.inject(lan({ url: "/assets/old.js" }))).statusCode).toBe(404);
    expect((await app.inject({ url: "/api/nope" })).json()).toEqual({
      error: "route GET /api/nope not found",
    });
    const traversal = await app.inject({ url: "/..%2f..%2fpackage.json" });
    expect(traversal.body).not.toContain('"name"');
    fs.rmSync(web, { recursive: true, force: true });
  });
});
