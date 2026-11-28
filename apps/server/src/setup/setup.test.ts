import type { SetupStatus, SetupTask } from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { unzipSync, strFromU8 } from "fflate";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { buildApp } from "../app.js";
import { readLocator } from "../config.js";
import { testContext, waitFor } from "../test-utils.js";
import {
  diagnosticsZip,
  nodeCheck,
  redact,
  redactPath,
  runDoctor,
  type DoctorDeps,
} from "./doctor.js";
import { SetupTasks, applyPullLine } from "./tasks.js";
import { terminalPlan } from "./terminal.js";

describe("SetupTasks", () => {
  it("runs npm install -g with the fixed package and records the outcome", async () => {
    const calls: string[][] = [];
    const tasks = new SetupTasks({
      run: (cmd, args, onLine) => {
        calls.push([cmd, ...args]);
        onLine("added 1 package");
        return Promise.resolve(0);
      },
    });
    const t = tasks.install("claude-code");
    // Second click while running returns the same task.
    expect(tasks.install("claude-code").id).toBe(t.id);
    await waitFor(() => tasks.get(t.id)?.status !== "running");
    expect(calls).toEqual([["npm", "install", "-g", "@anthropic-ai/claude-code"]]);
    expect(tasks.get(t.id)).toMatchObject({
      status: "done",
      progress: 1,
      log: ["added 1 package"],
    });
  });

  it("reports npm failures with a hint", async () => {
    const tasks = new SetupTasks({ run: () => Promise.resolve(243) });
    const t = tasks.install("codex");
    await waitFor(() => tasks.get(t.id)?.status !== "running");
    expect(tasks.get(t.id)?.status).toBe("error");
    expect(tasks.get(t.id)?.error).toMatch(/code 243/);
  });

  it("tracks ollama pull progress and errors", () => {
    const t: SetupTask = {
      id: "x",
      kind: "ollama-pull",
      label: "",
      status: "running",
      log: [],
      startedAt: "",
    };
    applyPullLine(t, JSON.stringify({ status: "pulling abc", total: 200, completed: 50 }));
    expect(t.progress).toBe(0.25);
    applyPullLine(t, JSON.stringify({ status: "success" }));
    expect(t.progress).toBe(1);
    expect(t.log).toEqual(["pulling abc", "success"]);
    expect(() => applyPullLine(t, JSON.stringify({ error: "model not found" }))).toThrow(
      /not found/,
    );
  });

  it("streams /api/pull from Ollama", async () => {
    const body = [
      '{"status":"pulling","total":10,"completed":10}',
      '{"status":"success"}',
      "",
    ].join("\n");
    const tasks = new SetupTasks({
      fetch: (() => Promise.resolve(new Response(body))) as unknown as typeof fetch,
    });
    const t = tasks.ollamaPull("http://127.0.0.1:11434", "qwen3:8b");
    await waitFor(() => tasks.get(t.id)?.status !== "running");
    expect(tasks.get(t.id)).toMatchObject({ status: "done", progress: 1 });
  });
});

describe("terminalPlan", () => {
  it("opens a new console on Windows, Terminal on macOS, the first terminal found on Linux", () => {
    expect(terminalPlan("claude", "win32")?.args).toContain("start");
    expect(terminalPlan("codex login", "darwin")?.file).toBe("osascript");
    const linux = terminalPlan("claude", "linux", (c) => (c === "xterm" ? "/usr/bin/xterm" : null));
    expect(linux).toEqual({ file: "/usr/bin/xterm", args: ["-e", "sh", "-c", "claude; exec sh"] });
    expect(terminalPlan("claude", "linux", () => null)).toBeNull();
  });
});

function deps(over: Partial<DoctorDeps> = {}): DoctorDeps {
  return {
    version: "0.2.0",
    dataRoot: fs.mkdtempSync(path.join(process.env.TEMP ?? "/tmp", "mnemo-doc-")),
    port: 4321,
    mode: "cli",
    defaultProvider: "claude-code",
    ollama: { host: "http://ollama.test" },
    hasKey: () => false,
    nodeVersion: "22.20.0",
    findCommand: (c) => (c === "claude" ? "/bin/claude" : null),
    detect: () => Promise.resolve({ available: false, version: "2.1", note: "Not logged in" }),
    mcpCheck: () => Promise.resolve({ ok: true, detail: "Started in 5 ms." }),
    portCheck: () => Promise.resolve("free"),
    fetch: (() => Promise.reject(new Error("down"))) as unknown as typeof fetch,
    ...over,
  };
}

describe("runDoctor", () => {
  it("flags old Node", () => {
    expect(nodeCheck("20.1.0").status).toBe("fail");
    expect(nodeCheck("22.0.0").status).toBe("ok");
  });

  it("gives each failure a fix and one-click actions", async () => {
    const r = await runDoctor(deps());
    const by = Object.fromEntries(r.checks.map((c) => [c.id, c]));
    expect(by.node?.status).toBe("ok");
    expect(by.port?.status).toBe("ok");
    expect(by.data?.status).toBe("ok");
    expect(by["agent:claude-code"]).toMatchObject({
      status: "fail",
      action: { kind: "login", provider: "claude-code" },
    });
    expect(by["agent:codex"]).toMatchObject({ status: "skip", action: { kind: "install" } });
    expect(by.mcp?.status).toBe("ok");
    expect(by.ollama?.status).toBe("skip");
    for (const c of r.checks.filter((x) => x.status === "fail")) expect(c.fix).toBeTruthy();
  });

  it("checks the Ollama model's tool support", async () => {
    const f = ((url: string) =>
      Promise.resolve(
        url.endsWith("/api/tags")
          ? Response.json({ models: [{ name: "gemma" }] })
          : Response.json({ capabilities: ["completion"] }),
      )) as unknown as typeof fetch;
    const r = await runDoctor(deps({ defaultProvider: "ollama", fetch: f }));
    const model = r.checks.find((c) => c.id === "ollama:model");
    expect(model).toMatchObject({ status: "fail", action: { kind: "ollama-pull" } });
  });

  it("reports a taken port and a missing API key", async () => {
    const r = await runDoctor(
      deps({ portCheck: () => Promise.resolve("taken"), defaultProvider: "anthropic-api" }),
    );
    expect(r.checks.find((c) => c.id === "port")?.fix).toMatch(/--port 4322/);
    expect(r.checks.find((c) => c.id === "api-key")?.status).toBe("fail");
  });
});

describe("redaction", () => {
  it("removes secrets and home paths", () => {
    expect(redactPath("/home/ann/x", "/home/ann", "ann")).toBe("~/x");
    expect(redact({ providers: { a: { apiKey: "sk-1", model: "m" } }, passwordHash: "h" })).toEqual(
      {
        providers: { a: { apiKey: "<redacted>", model: "m" } },
        passwordHash: "<redacted>",
      },
    );
  });

  it("writes a zip without keys", () => {
    const dir = fs.mkdtempSync(path.join(process.env.TEMP ?? "/tmp", "mnemo-zip-"));
    fs.writeFileSync(
      path.join(dir, "settings.json"),
      JSON.stringify({ providers: { x: { apiKey: "sk-secret" } } }),
    );
    const files = unzipSync(diagnosticsZip({ version: "1", createdAt: "", checks: [] }, dir));
    expect(Object.keys(files).sort()).toEqual([
      "README.txt",
      "remote.json",
      "report.json",
      "settings.json",
      "system.json",
    ]);
    expect(strFromU8(files["settings.json"] as Uint8Array)).not.toContain("sk-secret");
  });
});

describe("setup routes", () => {
  let ctx: Awaited<ReturnType<typeof testContext>>;
  let app: FastifyInstance;
  let home: string;
  beforeEach(async () => {
    ctx = await testContext();
    home = path.join(ctx.dataRoot, "home");
    app = buildApp({
      ctx,
      setup: {
        homeDir: home,
        tasks: new SetupTasks({ run: () => Promise.resolve(0) }),
        openLogin: (p) => ({ opened: true, command: p }),
      },
    });
    await app.ready();
  });
  afterEach(async () => {
    await app.close();
    await ctx.cleanup();
  });

  it("starts incomplete, saves completion, auto-approve and the data folder", async () => {
    const first = (await app.inject({ url: "/api/setup" })).json<SetupStatus>();
    expect(first).toMatchObject({
      completed: false,
      autoApprove: false,
      local: true,
      restartNeeded: false,
    });
    const next = path.join(ctx.dataRoot, "elsewhere");
    const res = await app.inject({
      method: "PUT",
      url: "/api/setup",
      payload: { completed: true, autoApprove: true, dataDir: next },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({
      completed: true,
      autoApprove: true,
      restartNeeded: true,
      nextDataRoot: next,
    });
    expect(readLocator(home).dataDir).toBe(next);
    expect(fs.existsSync(next)).toBe(true);
    expect(ctx.agents.systemPrompt()).toMatch(/Auto-approve is on/);
  });

  it("rejects relative data folders", async () => {
    const res = await app.inject({
      method: "PUT",
      url: "/api/setup",
      payload: { dataDir: "rel/dir" },
    });
    expect(res.statusCode).toBe(400);
  });

  it("runs installs as polled tasks and opens login terminals", async () => {
    const t = (
      await app.inject({
        method: "POST",
        url: "/api/setup/install",
        payload: { provider: "codex" },
      })
    ).json<SetupTask>();
    await waitFor(() => true);
    const polled = await app.inject({ url: `/api/setup/tasks/${t.id}` });
    expect(polled.statusCode).toBe(200);
    const bad = await app.inject({
      method: "POST",
      url: "/api/setup/install",
      payload: { provider: "rm -rf" },
    });
    expect(bad.statusCode).toBe(400);
    const login = await app.inject({
      method: "POST",
      url: "/api/setup/login",
      payload: { provider: "claude-code" },
    });
    expect(login.json()).toEqual({ opened: true, command: "claude-code" });
  });

  it("serves the diagnostics zip", async () => {
    const res = await app.inject({ url: "/api/diagnostics.zip" });
    expect(res.statusCode).toBe(200);
    expect(res.headers["content-type"]).toBe("application/zip");
  }, 30_000);
});
