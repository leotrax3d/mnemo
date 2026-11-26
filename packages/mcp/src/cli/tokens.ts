/**
 * `pnpm mcp:tokens`: size of everything the MCP server puts into an agent's context up front
 * (tool definitions, prompt list, resource list, instructions). Budget: < 2,500 tokens for tools.
 *
 * Token counts are an offline estimate (no tokenizer dependency, no network): chars / 3.4,
 * calibrated against Claude's reported input usage with and without the server (see STATUS.md).
 */
import { PROMPTS } from "../prompts.js";
import { RESOURCE_TEMPLATES, STATIC_RESOURCES } from "../resources.js";
import { INSTRUCTIONS, listToolDefinitions } from "../server.js";

export const TOOL_TOKEN_BUDGET = 2500;

export const CHARS_PER_TOKEN = 3.4;

export function estimateTokens(text: string): number {
  return Math.ceil(text.length / CHARS_PER_TOKEN);
}

export function tokenReport() {
  const tools = listToolDefinitions().map((t) => {
    const json = JSON.stringify(t);
    return {
      name: t.name,
      descWords: t.description?.split(/\s+/).filter(Boolean).length ?? 0,
      chars: json.length,
      tokens: estimateTokens(json),
    };
  });
  const prompts = estimateTokens(
    JSON.stringify(
      PROMPTS.map((p) => ({ name: p.name, description: p.description, arguments: p.arguments })),
    ),
  );
  const resources = estimateTokens(JSON.stringify({ STATIC_RESOURCES, RESOURCE_TEMPLATES }));
  const instructions = estimateTokens(INSTRUCTIONS);
  const toolTotal = tools.reduce((n, t) => n + t.tokens, 0);
  return { tools, toolTotal, prompts, resources, instructions };
}

function main(): void {
  const r = tokenReport();
  const w = Math.max(...r.tools.map((t) => t.name.length));
  console.log(`${"tool".padEnd(w)}  words  chars  ~tokens`);
  for (const t of [...r.tools].sort((a, b) => b.tokens - a.tokens)) {
    console.log(
      `${t.name.padEnd(w)}  ${String(t.descWords).padStart(5)}  ${String(t.chars).padStart(5)}  ${String(t.tokens).padStart(7)}`,
    );
  }
  console.log("-".repeat(w + 24));
  const ok = r.toolTotal < TOOL_TOKEN_BUDGET;
  console.log(
    `tools total: ~${r.toolTotal} tokens (${r.tools.length} tools, budget ${TOOL_TOKEN_BUDGET}) ${ok ? "OK" : "OVER BUDGET"}`,
  );
  console.log(
    `instructions: ~${r.instructions} · prompt list: ~${r.prompts} · resource list: ~${r.resources} (lists are fetched on demand)`,
  );
  if (!ok) process.exitCode = 1;
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("cli/tokens.ts")) main();
