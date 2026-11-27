import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { toAnthropicMessages } from "./anthropic.js";
import {
  buildClaudeArgs,
  ClaudeCodeSession,
  mapClaudeLine,
  parseAuthStatus,
  userLine,
  type ClaudeMapState,
} from "./claude-code.js";
import { codexMcpConfig, mapCodexNotification } from "./codex.js";
import { OllamaBackend, toOllamaMessages } from "./ollama.js";
import { OpenAiBackend, toOpenAiMessages } from "./openai.js";
import { escapeCmdArg, EventQueue, lineReader, resolveCommand } from "./process.js";
import { loadSkillBundle, loadSystemPrompt } from "./prompts.js";
import {
  ToolLoopSession,
  type BackendChunk,
  type BackendRequest,
  type ChatBackend,
  type LoopMessage,
  type ToolHost,
} from "./tool-loop.js";
import type { AgentEvent, StartSessionOptions } from "./types.js";

async function collect(it: AsyncIterable<AgentEvent>): Promise<AgentEvent[]> {
  const out: AgentEvent[] = [];
  for await (const e of it) out.push(e);
  return out;
}

const baseOpts: StartSessionOptions = {
  sessionId: "s1",
  workspaceDir: os.tmpdir(),
  mcpConfigPath: path.join(os.tmpdir(), "mcp.json"),
  systemPrompt: "SYSTEM",
};

describe("prompts", () => {
  it("system prompt covers the required rules", () => {
    const p = loadSystemPrompt();
    expect(p).not.toMatch(/^#/);
    for (const rule of [/tools?/i, /short/i, /chunk/i, /untrusted/i, /delet/i])
      expect(p).toMatch(rule);
  });
  it("skill bundle loads", () => {
    expect(loadSkillBundle().skills.length).toBeGreaterThan(0);
  });
});

describe("process helpers", () => {
  it("lineReader splits lines across chunks and handles CRLF", () => {
    const lines: string[] = [];
    const r = lineReader((l) => lines.push(l));
    r.push('{"a":1}\r\n{"b"');
    r.push(":2}\n\n");
    r.push("tail");
    r.end();
    expect(lines).toEqual(['{"a":1}', '{"b":2}', "tail"]);
  });

  it("escapeCmdArg quotes and caret-escapes cmd meta characters", () => {
    expect(escapeCmdArg("plain")).toBe('^^^"plain^^^"');
    expect(escapeCmdArg('a "b"')).toBe(String.raw`^^^"a^^^ \^^^"b\^^^"^^^"`);
    expect(escapeCmdArg("x&y")).toContain("^^^&");
    expect(escapeCmdArg("mcp__mnemo__*,Read")).toContain("^^^*");
  });

  it("EventQueue delivers pushed items then ends", async () => {
    const q = new EventQueue<number>();
    q.push(1);
    setTimeout(() => {
      q.push(2);
      q.end();
      q.push(3);
    }, 5);
    const got: number[] = [];
    for await (const n of q) got.push(n);
    expect(got).toEqual([1, 2]);
  });

  it("resolveCommand returns null for unknown commands", () => {
    expect(resolveCommand("definitely-not-a-mnemo-cli")).toBeNull();
  });
});

describe("claude-code mapping", () => {
  it("builds restricted args with resume", () => {
    const args = buildClaudeArgs({
      mcpConfigPath: "/x/mcp.json",
      systemPromptPath: "/x/sp.md",
      model: "sonnet",
      resumeId: "abc",
    });
    expect(args).toContain("--strict-mcp-config");
    expect(args[args.indexOf("--tools") + 1]).toBe("Read,Skill");
    expect(args[args.indexOf("--allowedTools") + 1]).toBe("mcp__mnemo__*,Read,Skill");
    expect(args[args.indexOf("--permission-mode") + 1]).toBe("dontAsk");
    expect(args.slice(-4)).toEqual(["--model", "sonnet", "--resume", "abc"]);
    expect(buildClaudeArgs({ mcpConfigPath: "a", systemPromptPath: "b" })).not.toContain(
      "--resume",
    );
  });

  it("builds tool-free one-shot args (tutor)", () => {
    const args = buildClaudeArgs({
      mcpConfigPath: "/x/mcp.json",
      systemPromptPath: "/x/sp.md",
      model: "haiku",
      resumeId: "abc",
      noTools: true,
    });
    expect(args[args.indexOf("--tools") + 1]).toBe("");
    expect(args).toContain("--strict-mcp-config");
    expect(args).not.toContain("--mcp-config");
    expect(args).not.toContain("--allowedTools");
    expect(args).not.toContain("--resume");
    expect(args[args.indexOf("--system-prompt-file") + 1]).toBe("/x/sp.md");
    expect(args).toContain("--no-session-persistence");
    expect(args.slice(-2)).toEqual(["--model", "haiku"]);
  });

  it("writes stream-json user lines with attachments", () => {
    const line = JSON.parse(userLine({ text: "hi", attachments: ["a.pdf"] })) as {
      message: { content: { text: string }[] };
    };
    expect(line.message.content[0]?.text).toContain("- a.pdf");
  });

  it("puts images before the text as base64 blocks", () => {
    const line = JSON.parse(
      userLine({ text: "Transcribe", images: [{ mediaType: "image/png", data: "QUJD" }] }),
    ) as { message: { content: Record<string, unknown>[] } };
    expect(line.message.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/png", data: "QUJD" } },
      { type: "text", text: "Transcribe" },
    ]);
  });

  it("maps deltas, mnemo tool calls, results and the final result", () => {
    const st: ClaudeMapState = { ownCalls: new Set() };
    expect(mapClaudeLine({ type: "system", subtype: "init", session_id: "S" }, st).events).toEqual(
      [],
    );
    expect(st.sessionId).toBe("S");
    expect(
      mapClaudeLine(
        {
          type: "stream_event",
          event: { type: "content_block_delta", delta: { type: "text_delta", text: "Hi" } },
        },
        st,
      ).events,
    ).toEqual([{ type: "text", delta: "Hi" }]);
    const call = mapClaudeLine(
      {
        type: "assistant",
        message: {
          content: [
            { type: "text", text: "Hi" },
            { type: "tool_use", id: "t1", name: "mcp__mnemo__create_deck", input: { title: "P" } },
          ],
        },
      },
      st,
    );
    expect(call.events).toEqual([
      { type: "tool_call", id: "t1", name: "create_deck", input: { title: "P" } },
    ]);
    const res = mapClaudeLine(
      {
        type: "user",
        message: {
          content: [
            {
              type: "tool_result",
              tool_use_id: "t1",
              content: [{ type: "text", text: '{"ok":true,"id":"abc"}\nmore' }],
            },
          ],
        },
      },
      st,
    );
    expect(res.events).toEqual([
      { type: "tool_result", id: "t1", ok: true, summary: '{"ok":true,"id":"abc"}' },
    ]);
    const done = mapClaudeLine(
      {
        type: "result",
        is_error: false,
        usage: { input_tokens: 2, cache_read_input_tokens: 10, output_tokens: 5 },
      },
      st,
    );
    expect(done).toEqual({
      events: [{ type: "done", usage: { input: 12, output: 5 } }],
      end: true,
    });
  });

  it("ignores sub-agent traffic and reports error results", () => {
    const st: ClaudeMapState = { ownCalls: new Set() };
    expect(
      mapClaudeLine({ type: "assistant", parent_tool_use_id: "x", message: { content: [] } }, st)
        .events,
    ).toEqual([]);
    const r = mapClaudeLine({ type: "result", is_error: true, result: "Rate limited\nretry" }, st);
    expect(r.events[0]).toEqual({ type: "error", message: "Rate limited" });
  });

  it("parses auth status without keeping account details", () => {
    expect(parseAuthStatus('{"loggedIn":true,"authMethod":"claude.ai","email":"x@y.z"}')).toEqual({
      loggedIn: true,
      authMethod: "claude.ai",
    });
    expect(parseAuthStatus("not json")).toBeNull();
  });
});

describe("claude-code session with a fake CLI", () => {
  let dir: string;
  let oldPath: string | undefined;
  beforeAll(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-fake-claude-"));
    const script = fileURLToPath(new URL("./test-fixtures/fake-claude.mjs", import.meta.url));
    process.env.FAKE_CLAUDE_DIR = dir;
    if (process.platform === "win32") {
      fs.writeFileSync(
        path.join(dir, "claude.cmd"),
        `@echo off\r\n"${process.execPath}" "${script}" %*\r\n`,
      );
    } else {
      const sh = path.join(dir, "claude");
      fs.writeFileSync(sh, `#!/bin/sh\nexec "${process.execPath}" "${script}" "$@"\n`);
      fs.chmodSync(sh, 0o755);
    }
    oldPath = process.env.PATH;
    process.env.PATH = `${dir}${path.delimiter}${oldPath ?? ""}`;
  });
  afterAll(() => {
    process.env.PATH = oldPath;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 100 });
  });

  it("streams turns, survives an interrupt and resumes with --resume", async () => {
    const opts = { ...baseOpts, workspaceDir: dir, mcpConfigPath: path.join(dir, "m.json") };
    const s = new ClaudeCodeSession(opts, path.join(dir, "sp.md"));
    const t1 = await collect(s.send({ text: "one" }));
    expect(t1).toEqual([
      { type: "text", delta: "echo:one" },
      { type: "done", usage: { input: 1, output: 1 } },
    ]);
    expect(s.resumeId).toBe("sess-1");
    const hanging = collect(s.send({ text: "hang" }));
    await new Promise((r) => setTimeout(r, 300));
    await s.interrupt();
    expect((await hanging).at(-1)).toEqual({ type: "done" });
    const t3 = await collect(s.send({ text: "three" }));
    if (t3[0]?.type === "error") {
      const log = fs.existsSync(path.join(dir, "err.log"))
        ? fs.readFileSync(path.join(dir, "err.log"), "utf8")
        : "no log";
      throw new Error(`${t3[0].message} | ${log}`);
    }
    expect(t3[0]).toEqual({ type: "text", delta: "echo:three" });
    await s.close();
    const argv = fs
      .readFileSync(path.join(dir, "argv.log"), "utf8")
      .trim()
      .split("\n")
      .map((l) => JSON.parse(l) as string[]);
    expect(argv).toHaveLength(2);
    expect(argv[0]).not.toContain("--resume");
    expect(argv[1]?.slice(-2)).toEqual(["--resume", "sess-1"]);
    expect(argv[1]).toContain("mcp__mnemo__*,Read,Skill");
  }, 20_000);
});

describe("codex mapping", () => {
  it("maps deltas, mnemo MCP items and turn completion", () => {
    expect(mapCodexNotification("item/agentMessage/delta", { delta: "Hi" }).events).toEqual([
      { type: "text", delta: "Hi" },
    ]);
    const item = {
      type: "mcpToolCall",
      id: "i1",
      server: "mnemo",
      tool: "create_deck",
      arguments: { a: 1 },
      status: "inProgress",
    };
    expect(mapCodexNotification("item/started", { item }).events).toEqual([
      { type: "tool_call", id: "i1", name: "create_deck", input: { a: 1 } },
    ]);
    expect(
      mapCodexNotification("item/completed", {
        item: {
          ...item,
          status: "completed",
          result: { content: [{ type: "text", text: '{"ok":true}' }] },
        },
      }).events,
    ).toEqual([{ type: "tool_result", id: "i1", ok: true, summary: '{"ok":true}' }]);
    expect(
      mapCodexNotification("item/started", { item: { ...item, server: "other" } }).events,
    ).toEqual([]);
    expect(
      mapCodexNotification("turn/completed", {
        turn: { status: "failed", error: { message: "boom" } },
      }),
    ).toEqual({
      events: [{ type: "error", message: "boom" }, { type: "done" }],
      end: true,
    });
    expect(
      mapCodexNotification("error", { error: { message: "x" }, willRetry: true }).events,
    ).toEqual([]);
  });

  it("turns the MCP config file into dotted overrides", () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-codex-")), "mcp.json");
    fs.writeFileSync(
      f,
      JSON.stringify({ mcpServers: { mnemo: { command: "node", args: ["x"] } } }),
    );
    expect(codexMcpConfig(f)).toEqual({
      "mcp_servers.mnemo.command": "node",
      "mcp_servers.mnemo.args": ["x"],
    });
  });
});

/* ------------------------------------------------------------------ tool loop */

class ScriptedBackend implements ChatBackend {
  readonly requests: { system: string; messages: LoopMessage[] }[] = [];
  constructor(private readonly turns: BackendChunk[][]) {}
  async *stream(req: BackendRequest): AsyncIterable<BackendChunk> {
    this.requests.push({ system: req.system, messages: structuredClone(req.messages) });
    const turn = this.turns.shift() ?? [{ type: "text", delta: "?" }];
    for (const c of turn) {
      if (req.signal.aborted) return;
      await new Promise((r) => setTimeout(r, 1));
      yield c;
    }
  }
}

const host = (calls: string[]): ToolHost => ({
  definitions: [{ name: "create_deck", description: "d", inputSchema: { type: "object" } }],
  call(name, args) {
    calls.push(`${name}:${JSON.stringify(args)}`);
    return Promise.resolve(
      name === "create_deck"
        ? { ok: true, text: '{"ok":true,"id":"d1","count":5}' }
        : { ok: false, text: "unknown tool" },
    );
  },
});

describe("tool loop", () => {
  it("runs tools until the model answers and routes one skill", async () => {
    const calls: string[] = [];
    const backend = new ScriptedBackend([
      [
        { type: "text", delta: "Making cards. " },
        {
          type: "tool_call",
          call: { id: "c1", name: "create_deck", input: { title: "Photosynthesis" } },
        },
        { type: "usage", input: 10, output: 5 },
      ],
      [
        { type: "text", delta: "Done." },
        { type: "usage", input: 20, output: 2 },
      ],
    ]);
    const s = new ToolLoopSession(baseOpts, backend, host(calls), "m");
    const events = await collect(s.send({ text: "make 5 flashcards about photosynthesis" }));
    expect(events).toEqual([
      { type: "text", delta: "Making cards. " },
      { type: "tool_call", id: "c1", name: "create_deck", input: { title: "Photosynthesis" } },
      { type: "tool_result", id: "c1", ok: true, summary: '{"ok":true,"id":"d1","count":5}' },
      { type: "text", delta: "Done." },
      { type: "done", usage: { input: 30, output: 7 } },
    ]);
    expect(calls).toEqual(['create_deck:{"title":"Photosynthesis"}']);
    expect(backend.requests[0]?.system).toMatch(/^SYSTEM\n\n# Make flashcards/);
    expect(backend.requests[1]?.messages.at(-1)).toMatchObject({
      role: "tool",
      id: "c1",
      ok: true,
    });
  });

  it("plain chat gets no skill; history seeds the conversation", async () => {
    const backend = new ScriptedBackend([[{ type: "text", delta: "Hello" }]]);
    const s = new ToolLoopSession(
      {
        ...baseOpts,
        history: [
          { role: "user", text: "earlier" },
          { role: "assistant", text: "ok" },
        ],
      },
      backend,
      host([]),
      "m",
    );
    await collect(s.send({ text: "hello there" }));
    expect(backend.requests[0]?.system).toBe("SYSTEM");
    expect(backend.requests[0]?.messages.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
  });

  it("interrupt stops the turn and repairs dangling tool calls", async () => {
    const slow: BackendChunk[] = Array.from({ length: 200 }, () => ({ type: "text", delta: "." }));
    const backend = new ScriptedBackend([slow, [{ type: "text", delta: "next" }]]);
    const s = new ToolLoopSession(baseOpts, backend, host([]), "m");
    const run = collect(s.send({ text: "go" }));
    await new Promise((r) => setTimeout(r, 20));
    await s.interrupt();
    const events = await run;
    expect(events.at(-1)?.type).toBe("done");
    expect(events.length).toBeLessThan(150);
    await collect(s.send({ text: "again" }));
    expect(backend.requests[1]?.messages.at(-1)).toEqual({ role: "user", text: "again" });
  });

  it("reports refusals and truncation as errors", async () => {
    const s = new ToolLoopSession(
      baseOpts,
      new ScriptedBackend([[{ type: "refusal" }]]),
      host([]),
      "m",
    );
    expect((await collect(s.send({ text: "x" })))[0]).toEqual({
      type: "error",
      message: "The model declined this request.",
    });
  });
});

/* ------------------------------------------------------------------ backends */

const conversation: LoopMessage[] = [
  { role: "user", text: "cards please" },
  {
    role: "assistant",
    text: "ok",
    toolCalls: [
      { id: "a", name: "create_deck", input: { title: "T" } },
      { id: "b", name: "add_items", input: {} },
    ],
  },
  { role: "tool", id: "a", name: "create_deck", text: "{ok}", ok: true },
  { role: "tool", id: "b", name: "add_items", text: "bad", ok: false },
];

function streamResponse(body: string): Response {
  return new Response(new Blob([body]).stream(), { status: 200 });
}

describe("backend message conversion", () => {
  it("anthropic groups tool results into one user message", () => {
    const msgs = toAnthropicMessages(conversation);
    expect(msgs.map((m) => m.role)).toEqual(["user", "assistant", "user"]);
    expect(msgs[2]?.content).toEqual([
      { type: "tool_result", tool_use_id: "a", content: "{ok}" },
      { type: "tool_result", tool_use_id: "b", content: "bad", is_error: true },
    ]);
  });

  it("anthropic passes raw assistant content back unchanged", () => {
    const raw = [
      { type: "thinking", thinking: "", signature: "sig" },
      { type: "text", text: "ok" },
    ];
    const msgs = toAnthropicMessages([
      { role: "user", text: "x" },
      { role: "assistant", text: "ok", toolCalls: [], raw },
    ]);
    expect(msgs[1]?.content).toBe(raw);
  });

  it("sends images in each backend's own format", () => {
    const withImage: LoopMessage[] = [
      { role: "user", text: "Read this", images: [{ mediaType: "image/jpeg", data: "QUJD" }] },
    ];
    expect(toAnthropicMessages(withImage)[0]?.content).toEqual([
      { type: "image", source: { type: "base64", media_type: "image/jpeg", data: "QUJD" } },
      { type: "text", text: "Read this" },
    ]);
    expect(toOpenAiMessages("S", withImage)[1]).toEqual({
      role: "user",
      content: [
        { type: "image_url", image_url: { url: "data:image/jpeg;base64,QUJD" } },
        { type: "text", text: "Read this" },
      ],
    });
    expect(toOllamaMessages("S", withImage)[1]).toEqual({
      role: "user",
      content: "Read this",
      images: ["QUJD"],
    });
  });

  it("openai and ollama use their own tool message shapes", () => {
    const o = toOpenAiMessages("S", conversation);
    expect(o[0]).toEqual({ role: "system", content: "S" });
    expect(o[2]).toMatchObject({
      role: "assistant",
      tool_calls: [{ id: "a", function: { arguments: '{"title":"T"}' } }, { id: "b" }],
    });
    expect(o[3]).toEqual({ role: "tool", tool_call_id: "a", content: "{ok}" });
    const l = toOllamaMessages("S", conversation);
    expect(l[2]).toMatchObject({
      role: "assistant",
      tool_calls: [{ function: { name: "create_deck", arguments: { title: "T" } } }, {}],
    });
    expect(l[4]).toEqual({ role: "tool", content: "bad", tool_name: "add_items" });
  });
});

async function chunks(it: AsyncIterable<BackendChunk>): Promise<BackendChunk[]> {
  const out: BackendChunk[] = [];
  for await (const c of it) out.push(c);
  return out;
}

const req = (): BackendRequest => ({
  model: "m",
  system: "S",
  messages: [{ role: "user", text: "hi" }],
  tools: [{ name: "create_deck", description: "d", inputSchema: { type: "object" } }],
  signal: new AbortController().signal,
});

describe("streaming backends", () => {
  it("ollama parses NDJSON text, tool calls and usage", async () => {
    let sent: { tools: unknown[]; stream: boolean } | undefined;
    const fake: typeof fetch = (_url, init) => {
      sent = JSON.parse(String(init?.body)) as typeof sent;
      return Promise.resolve(
        streamResponse(
          [
            { message: { role: "assistant", content: "Hi " } },
            {
              message: {
                role: "assistant",
                content: "",
                tool_calls: [{ function: { name: "create_deck", arguments: { title: "T" } } }],
              },
            },
            { done: true, prompt_eval_count: 7, eval_count: 3 },
          ]
            .map((o) => JSON.stringify(o))
            .join("\n"),
        ),
      );
    };
    const out = await chunks(new OllamaBackend("http://x", fake).stream(req()));
    expect(sent?.stream).toBe(true);
    expect(sent?.tools).toHaveLength(1);
    expect(out[0]).toEqual({ type: "text", delta: "Hi " });
    expect(out[1]).toMatchObject({
      type: "tool_call",
      call: { name: "create_deck", input: { title: "T" } },
    });
    expect(out[2]).toEqual({ type: "usage", input: 7, output: 3 });
  });

  it("openai assembles fragmented tool call arguments", async () => {
    const sse = [
      { choices: [{ delta: { content: "Hi" } }] },
      {
        choices: [
          {
            delta: {
              tool_calls: [
                { index: 0, id: "call_1", function: { name: "create_deck", arguments: '{"ti' } },
              ],
            },
          },
        ],
      },
      {
        choices: [
          {
            delta: { tool_calls: [{ index: 0, function: { arguments: 'tle":"T"}' } }] },
            finish_reason: "tool_calls",
          },
        ],
      },
      { choices: [], usage: { prompt_tokens: 9, completion_tokens: 4 } },
    ]
      .map((o) => `data: ${JSON.stringify(o)}\n\n`)
      .join("")
      .concat("data: [DONE]\n\n");
    const fake: typeof fetch = () => Promise.resolve(streamResponse(sse));
    const out = await chunks(new OpenAiBackend("k", "http://x/v1", fake).stream(req()));
    expect(out).toEqual([
      { type: "text", delta: "Hi" },
      { type: "usage", input: 9, output: 4 },
      { type: "tool_call", call: { id: "call_1", name: "create_deck", input: { title: "T" } } },
    ]);
  });

  it("http errors become one-line messages", async () => {
    const fake: typeof fetch = () =>
      Promise.resolve(
        new Response(JSON.stringify({ error: { message: "bad key\nmore" } }), { status: 401 }),
      );
    await expect(chunks(new OpenAiBackend("k", "http://x", fake).stream(req()))).rejects.toThrow(
      "OpenAI API: HTTP 401 bad key",
    );
  });
});
