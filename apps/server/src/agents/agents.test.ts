import type { ChatEvent, Deck, ProvidersDto, SessionDetail, SessionDto } from "@mnemo/core";
import {
  EventQueue,
  createOllamaProvider,
  type AgentEvent,
  type AgentProvider,
  type SendMessage,
} from "@mnemo/providers";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { startServer, type RunningServer } from "../harness.js";
import { tempDir } from "../test-utils.js";
import type { ProvidersFactory } from "./service.js";

/** Scripted Ollama: turn 1 creates a 5-card deck, turn 2 answers. */
function scriptedOllama(): typeof fetch {
  let chat = 0;
  const ndjson = (lines: object[]) =>
    new Response(lines.map((l) => JSON.stringify(l)).join("\n"), { status: 200 });
  return (input) => {
    const url = String(input);
    if (url.endsWith("/api/show")) {
      return Promise.resolve(Response.json({ capabilities: ["completion", "tools"] }));
    }
    if (url.endsWith("/api/version")) return Promise.resolve(Response.json({ version: "0.40.0" }));
    if (url.endsWith("/api/tags")) {
      return Promise.resolve(Response.json({ models: [{ name: "qwen3:8b" }] }));
    }
    chat++;
    if (chat === 1) {
      const cards = ["light", "water", "CO2", "glucose", "oxygen"].map((w) => ({
        kind: "basic",
        front: `Role of ${w} in photosynthesis?`,
        back: `It is ${w}.`,
      }));
      return Promise.resolve(
        ndjson([
          { message: { role: "assistant", content: "Creating the deck. " } },
          {
            message: {
              role: "assistant",
              content: "",
              tool_calls: [
                {
                  function: { name: "create_deck", arguments: { title: "Photosynthesis", cards } },
                },
              ],
            },
          },
          { done: true, prompt_eval_count: 100, eval_count: 50 },
        ]),
      );
    }
    return Promise.resolve(
      ndjson([
        { message: { role: "assistant", content: "Made 5 cards." } },
        { done: true, prompt_eval_count: 120, eval_count: 5 },
      ]),
    );
  };
}

/** A provider whose turns can be held open (interrupt tests) and whose input is recorded. */
function controllable() {
  const sent: SendMessage[] = [];
  let current: EventQueue<AgentEvent> | null = null;
  const provider: AgentProvider = {
    id: "claude-code",
    capabilities: { vision: true, tools: true, resume: true },
    detect: () => Promise.resolve({ available: true, version: "9.9.9", note: "Logged in" }),
    startSession: (opts) =>
      Promise.resolve({
        id: opts.sessionId,
        resumeId: "resume-1",
        send(msg) {
          sent.push(msg);
          current = new EventQueue<AgentEvent>();
          current.push({ type: "text", delta: "Working" });
          if (msg.text !== "hang") {
            current.push({ type: "done" });
            current.end();
          }
          return current;
        },
        interrupt() {
          current?.push({ type: "done" });
          current?.end();
          return Promise.resolve();
        },
        close: () => Promise.resolve(),
      }),
  };
  return { provider, sent };
}

describe("agent sessions", () => {
  let server: RunningServer;
  let dataRoot: string;
  let ws: string;
  let events: ChatEvent[];
  let ctl: ReturnType<typeof controllable>;

  const call = async <T>(
    method: string,
    url: string,
    body?: unknown,
  ): Promise<{ status: number; data: T }> => {
    const res = await fetch(`${server.url}/api${url}`, {
      method,
      headers: body === undefined ? {} : { "content-type": "application/json" },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
    return { status: res.status, data: (await res.json()) as T };
  };

  const idle = (sid: string) =>
    new Promise<void>((resolve) => {
      const off = server.ctx.bus.on((e) => {
        if (e.kind === "chat.turn" && e.sessionId === sid && e.status === "idle") {
          off();
          resolve();
        }
      });
    });

  beforeEach(async () => {
    dataRoot = tempDir();
    ctl = controllable();
    const factory: ProvidersFactory = ({ settings, tools }) => [
      ctl.provider,
      createOllamaProvider({
        host: () => settings.provider("ollama").host ?? "http://ollama.test",
        defaultModel: () => settings.provider("ollama").model,
        tools,
        fetch: scriptedOllama(),
      }),
    ];
    server = await startServer({ dataRoot, providers: factory, scheduler: { enableFuzz: false } });
    events = [];
    server.ctx.bus.on((e) => {
      if (e.kind.startsWith("chat.")) events.push(e as ChatEvent);
    });
    ws = (await call<{ id: string }>("POST", "/workspaces", { name: "Bio" })).data.id;
  });

  afterEach(async () => {
    await server.close();
    fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5 });
  });

  it("lists providers with detection; API keys are stored but never returned", async () => {
    const list = await call<ProvidersDto>("GET", "/providers");
    expect(list.status).toBe(200);
    expect(list.data.defaultProvider).toBe("claude-code");
    const ollama = list.data.providers.find((p) => p.id === "ollama");
    expect(ollama).toMatchObject({ available: true, version: "0.40.0", models: ["qwen3:8b"] });
    expect(ollama?.setup.length).toBeGreaterThan(0);

    const put = await call<ProvidersDto>("PUT", "/providers/settings", {
      defaultProvider: "ollama",
      providers: { ollama: { model: "qwen3:8b" }, "anthropic-api": { apiKey: "sk-secret-123" } },
    });
    expect(put.data.defaultProvider).toBe("ollama");
    expect(JSON.stringify(put.data)).not.toContain("sk-secret");
    expect(put.data.providers.find((p) => p.id === "ollama")?.model).toBe("qwen3:8b");
    expect(fs.readFileSync(path.join(dataRoot, "settings.json"), "utf8")).toContain(
      "sk-secret-123",
    );

    const bad = await call<{ error: string }>("PUT", "/providers/settings", {
      defaultProvider: "gpt",
    });
    expect(bad.status).toBe(400);
  });

  it("ollama: 'make 5 flashcards about photosynthesis' creates a deck live", async () => {
    const s = await call<SessionDto>("POST", `/workspaces/${ws}/sessions`, {
      provider: "ollama",
      model: "qwen3:8b",
    });
    expect(s.status).toBe(201);
    const sid = s.data.id;
    const done = idle(sid);
    const sent = await call<{ turnId: string }>(
      "POST",
      `/workspaces/${ws}/sessions/${sid}/messages`,
      {
        text: "make 5 flashcards about photosynthesis",
      },
    );
    expect(sent.status).toBe(202);
    await done;

    const decks = server.ctx.store.objects(ws).filter((o) => o.type === "deck") as Deck[];
    expect(decks).toHaveLength(1);
    expect(decks[0]?.cards).toHaveLength(5);
    const deckId = decks[0]?.id;

    const streamed = events.filter((e) => e.kind === "chat.event").map((e) => e.event);
    expect(streamed[0]).toEqual({ type: "text", delta: "Creating the deck. " });
    expect(streamed.find((e) => e.type === "tool_result")).toMatchObject({
      ok: true,
      objectId: deckId,
    });
    expect(events.at(-1)).toMatchObject({ kind: "chat.turn", status: "idle" });

    const detail = await call<SessionDetail>("GET", `/workspaces/${ws}/sessions/${sid}`);
    expect(detail.data.session).toMatchObject({
      title: "make 5 flashcards about photosynthesis",
      running: false,
    });
    expect(detail.data.entries.map((e) => e.kind)).toEqual(["user", "assistant"]);
    const reply = detail.data.entries[1];
    expect(reply).toMatchObject({
      text: "Creating the deck. Made 5 cards.",
      tools: [{ name: "create_deck", ok: true, objectId: deckId }],
      usage: { input: 220, output: 55 },
      parts: [
        { type: "text", text: "Creating the deck. " },
        { type: "tool", id: expect.any(String) },
        { type: "text", text: "Made 5 cards." },
      ],
    });
    const file = path.join(server.ctx.store.workspaceDir(ws), "chats", `${sid}.jsonl`);
    expect(fs.readFileSync(file, "utf8").trim().split("\n")).toHaveLength(2);

    const list = await call<SessionDto[]>("GET", `/workspaces/${ws}/sessions`);
    expect(list.data.map((x) => x.id)).toEqual([sid]);
  });

  it("interrupts a running turn and rejects a second message meanwhile", async () => {
    const sid = (
      await call<SessionDto>("POST", `/workspaces/${ws}/sessions`, { provider: "claude-code" })
    ).data.id;
    const done = idle(sid);
    await call("POST", `/workspaces/${ws}/sessions/${sid}/messages`, { text: "hang" });
    await new Promise((r) => setTimeout(r, 30));
    expect((await call<SessionDto>("GET", `/workspaces/${ws}/sessions/${sid}`)).data).toMatchObject(
      {
        session: { running: true },
      },
    );
    const busy = await call<{ error: string }>(
      "POST",
      `/workspaces/${ws}/sessions/${sid}/messages`,
      { text: "x" },
    );
    expect(busy.status).toBe(409);
    expect((await call("POST", `/workspaces/${ws}/sessions/${sid}/interrupt`)).status).toBe(200);
    await done;
    const detail = (await call<SessionDetail>("GET", `/workspaces/${ws}/sessions/${sid}`)).data;
    expect(detail.entries[1]).toMatchObject({
      kind: "assistant",
      text: "Working",
      interrupted: true,
    });
    expect(server.ctx.sessions.get(sid)?.resumeId).toBe("resume-1");
  });

  it("chips render the MCP prompt with the typed topic", async () => {
    const sid = (
      await call<SessionDto>("POST", `/workspaces/${ws}/sessions`, { provider: "claude-code" })
    ).data.id;
    const done = idle(sid);
    await call("POST", `/workspaces/${ws}/sessions/${sid}/messages`, {
      text: "the Krebs cycle",
      action: { name: "make-flashcards", args: { count: "8" } },
    });
    await done;
    const text = ctl.sent[0]?.text ?? "";
    expect(text).toMatch(/^Create flashcards\./);
    expect(text).toContain("Make about 8 cards.");
    expect(text).toContain("Topic and details from the user: the Krebs cycle");
    expect(ctl.sent[0]?.action).toBe("make-flashcards");
    const detail = (await call<SessionDetail>("GET", `/workspaces/${ws}/sessions/${sid}`)).data;
    expect(detail.entries[0]).toMatchObject({
      kind: "user",
      text: "the Krebs cycle",
      action: "make-flashcards",
    });
  });

  it("attached sources reach the agent as summary + chunk index, never as full text", async () => {
    const body = Array.from(
      { length: 12 },
      (_, i) => `## Part ${i}\n\n${`Fact ${i} about osmosis and membranes. `.repeat(60)}`,
    ).join("\n\n");
    const src = server.ctx.sources.create(ws, {
      title: "Osmosis notes",
      kind: "markdown",
      markdown: `# Osmosis\n\nOsmosis moves water across membranes.\n\n${body}`,
    });
    const sid = (
      await call<SessionDto>("POST", `/workspaces/${ws}/sessions`, { provider: "claude-code" })
    ).data.id;
    const done = idle(sid);
    const res = await call("POST", `/workspaces/${ws}/sessions/${sid}/messages`, {
      text: "",
      sources: [src.id],
      action: { name: "make-flashcards" },
    });
    expect(res.status).toBe(202);
    await done;
    const text = ctl.sent[0]?.text ?? "";
    expect(text).toMatch(/^Create flashcards\./);
    expect(text).toContain(`<source id="${src.id}" title="Osmosis notes"`);
    expect(text).toContain("Summary: Osmosis moves water across membranes.");
    expect(text).toMatch(/Chunks: 0 Osmosis \| 1 Part/);
    expect(text).not.toContain("Fact 5 about osmosis");
    // Far smaller than the source itself.
    expect(text.length).toBeLessThan(src.chars / 5);
    const detail = (await call<SessionDetail>("GET", `/workspaces/${ws}/sessions/${sid}`)).data;
    expect(detail.entries[0]).toMatchObject({
      kind: "user",
      sources: [{ id: src.id, title: "Osmosis notes", kind: "markdown" }],
    });
    expect(detail.session.title).toBe("make flashcards");

    const missing = await call<{ error: string }>(
      "POST",
      `/workspaces/${ws}/sessions/${sid}/messages`,
      {
        text: "hi",
        sources: ["nosuchsrc1"],
      },
    );
    expect(missing).toEqual({
      status: 404,
      data: { error: 'sources: source "nosuchsrc1" not found' },
    });
  });

  it("validates input, renames and deletes sessions", async () => {
    expect((await call("POST", `/workspaces/${ws}/sessions`, { provider: "nope" })).status).toBe(
      400,
    );
    expect((await call("POST", `/workspaces/${ws}/sessions`, { provider: "codex" })).status).toBe(
      400,
    );
    expect((await call("GET", `/workspaces/${ws}/sessions/missing123`)).status).toBe(404);
    const sid = (
      await call<SessionDto>("POST", `/workspaces/${ws}/sessions`, { provider: "claude-code" })
    ).data.id;
    expect(
      (await call("POST", `/workspaces/${ws}/sessions/${sid}/messages`, { text: "  " })).status,
    ).toBe(400);
    expect(
      (await call("POST", `/workspaces/${ws}/sessions/${sid}/messages`, { text: "x", extra: 1 }))
        .status,
    ).toBe(400);
    const renamed = await call<SessionDto>("PATCH", `/workspaces/${ws}/sessions/${sid}`, {
      title: "Renamed",
      model: "opus",
    });
    expect(renamed.data).toMatchObject({ title: "Renamed", model: "opus" });
    expect((await call("DELETE", `/workspaces/${ws}/sessions/${sid}`)).status).toBe(200);
    expect((await call<SessionDto[]>("GET", `/workspaces/${ws}/sessions`)).data).toEqual([]);
    expect(events.filter((e) => e.kind === "chat.session").map((e) => e.change)).toEqual([
      "created",
      "updated",
      "deleted",
    ]);
  });

  it("reports a provider that fails to start as an error turn", async () => {
    await call("PUT", "/providers/settings", {
      providers: { ollama: { host: "http://ollama.test" } },
    });
    const sid = (
      await call<SessionDto>("POST", `/workspaces/${ws}/sessions`, { provider: "ollama" })
    ).data.id;
    const done = idle(sid);
    await call("POST", `/workspaces/${ws}/sessions/${sid}/messages`, { text: "hi" });
    await done;
    const detail = (await call<SessionDetail>("GET", `/workspaces/${ws}/sessions/${sid}`)).data;
    expect(detail.entries[1]).toMatchObject({
      kind: "assistant",
      error: expect.stringContaining("Pick an Ollama model"),
    });
  });
});
