/**
 * Ollama: Mnemo runs the tool loop itself (as the providers package will). The system prompt is
 * the bundle preamble plus only the routed skill; tools are executed in-process through the same
 * callTool() the MCP server uses, against the case's server over REST.
 */
import { callTool, connect, listToolDefinitions } from "@mnemo/mcp";
import { routeSkill, type PromptBundle } from "@mnemo/skills";
import fs from "node:fs";
import { fileURLToPath } from "node:url";
import type { EvalCase } from "../case.js";
import type { CaseEnv } from "../env.js";
import type { RunRecord } from "../shared.js";

const BUNDLE = fileURLToPath(
  new URL("../../../packages/providers/prompts/skills.json", import.meta.url),
);
const MAX_TURNS = 20;

interface OllamaMessage {
  role: "system" | "user" | "assistant" | "tool";
  content: string;
  tool_calls?: { function: { name: string; arguments: Record<string, unknown> } }[];
  tool_name?: string;
}

export interface OllamaOptions {
  model: string;
  host: string;
  timeoutMs: number;
}

async function ollama<T>(
  host: string,
  path: string,
  body: unknown,
  signal: AbortSignal,
): Promise<T> {
  const res = await fetch(`${host}${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(body),
    signal,
  });
  if (!res.ok) throw new Error(`ollama ${path}: HTTP ${res.status} ${await res.text()}`);
  return (await res.json()) as T;
}

/** Throws with a clear message when the model can't call tools. */
export async function checkOllamaModel(opts: OllamaOptions): Promise<void> {
  const ctl = new AbortController();
  let info: { capabilities?: string[] };
  try {
    info = await ollama(opts.host, "/api/show", { model: opts.model }, ctl.signal);
  } catch (err) {
    throw new Error(
      `Ollama not reachable at ${opts.host} or model "${opts.model}" missing: ${(err as Error).message}`,
      { cause: err },
    );
  }
  if (info.capabilities && !info.capabilities.includes("tools")) {
    throw new Error(`Ollama model "${opts.model}" has no tool support; pick a tools-capable model`);
  }
}

export async function runOllama(
  c: EvalCase,
  env: CaseEnv,
  opts: OllamaOptions,
): Promise<RunRecord> {
  const bundle = JSON.parse(fs.readFileSync(BUNDLE, "utf8")) as PromptBundle;
  const skill = routeSkill(bundle.skills, { action: c.mcpPrompt?.name, text: env.prompt });
  // MCP-prompt cases already carry the skill body in the prompt text.
  const system = [bundle.preamble, !c.mcpPrompt && skill ? `\n\n${skill.body}` : ""].join("");
  const tools = listToolDefinitions().map((t) => ({
    type: "function",
    function: { name: t.name, description: t.description, parameters: t.inputSchema },
  }));
  const api = connect({
    dataRoot: env.dataRoot,
    url: env.server.url,
    token: env.server.token,
    workspace: env.workspace.id,
  });
  const ctx = { api, now: () => new Date() };
  const messages: OllamaMessage[] = [
    { role: "system", content: system },
    { role: "user", content: env.prompt },
  ];
  const record: RunRecord = {
    model: `ollama:${opts.model}`,
    toolCalls: [],
    reply: "",
    tokens: { input: 0, cacheRead: 0, cacheWrite: 0, output: 0 },
    turns: 0,
    durationMs: 0,
  };
  const started = Date.now();
  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), opts.timeoutMs);
  try {
    for (let turn = 0; turn < MAX_TURNS; turn++) {
      const res = await ollama<{
        message: OllamaMessage;
        prompt_eval_count?: number;
        eval_count?: number;
      }>(opts.host, "/api/chat", { model: opts.model, messages, tools, stream: false }, ctl.signal);
      record.turns++;
      record.tokens.input += res.prompt_eval_count ?? 0;
      record.tokens.output += res.eval_count ?? 0;
      messages.push(res.message);
      const calls = res.message.tool_calls ?? [];
      if (calls.length === 0) {
        record.reply = res.message.content;
        break;
      }
      for (const call of calls) {
        const out = await callTool(ctx, call.function.name, call.function.arguments);
        const text = out.content.map((b) => (b.type === "text" ? b.text : "")).join("\n");
        record.toolCalls.push({
          name: call.function.name,
          ok: !out.isError,
          ...(out.isError ? { error: text.slice(0, 200) } : {}),
        });
        messages.push({ role: "tool", content: text, tool_name: call.function.name });
      }
    }
  } catch (err) {
    record.error = ctl.signal.aborted
      ? `timeout after ${Math.round(opts.timeoutMs / 1000)} s`
      : (err as Error).message;
  } finally {
    clearTimeout(timer);
  }
  record.durationMs = Date.now() - started;
  return record;
}
