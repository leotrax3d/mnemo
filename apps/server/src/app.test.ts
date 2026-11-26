import { afterEach, describe, expect, it } from "vitest";
import { buildApp } from "./app.js";
import { readConfig } from "./config.js";

describe("GET /api/health", () => {
  const app = buildApp();
  afterEach(async () => {
    await app.close();
  });

  it("reports ok", async () => {
    const res = await app.inject({ method: "GET", url: "/api/health" });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ ok: true, name: "mnemo" });
  });
});

describe("readConfig", () => {
  it("binds to loopback on 4321 by default", () => {
    expect(readConfig({})).toEqual({ host: "127.0.0.1", port: 4321 });
  });

  it("honours overrides", () => {
    expect(readConfig({ MNEMO_HOST: "0.0.0.0", MNEMO_PORT: "5000" })).toEqual({
      host: "0.0.0.0",
      port: 5000,
    });
  });

  it("rejects invalid ports", () => {
    expect(() => readConfig({ MNEMO_PORT: "abc" })).toThrow(/MNEMO_PORT/);
    expect(() => readConfig({ MNEMO_PORT: "70000" })).toThrow(/MNEMO_PORT/);
  });
});
