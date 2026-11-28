/**
 * `pnpm mcp:tokens`: size of everything the MCP server puts into an agent's context up front
 * (tool definitions, prompt list, resource list, instructions). Aim: < 2,500 tokens for tools.
 *
 * Token counts are an offline estimate (no tokenizer dependency, no network), calibrated against
 * Claude Code: the same prompt with and without mnemo-mcp, difference of reported input usage.
 * Two measurements (2026-11-26, claude-opus-5-5: 8642 chars → 4198, 7385 chars → 3663 tokens)
 * fit 2.35 chars/token plus ~520 tokens of fixed per-server framing added by Claude Code.
 * JSON Schema tokenizes densely; plain-prose ratios (≈ 4 chars/token) undercount by ~40%.
 */
import { PROMPTS } from "../prompts.js";
import { RESOURCE_TEMPLATES, STATIC_RESOURCES } from "../resources.js";
import { INSTRUCTIONS, listToolDefinitions } from "../server.js";

/** The target from PROMPTS.md. */
export const TOOL_TOKEN_AIM = 2500;
/** Hard regression ceiling enforced in tests and by this script's exit code. */
// Raised from 2800 when image occlusion and math generators added two create tools (8 types).
export const TOOL_TOKEN_CEILING = 3300;

export const CHARS_PER_TOKEN = 2.35;
/** Measured fixed overhead Claude Code adds per MCP server (not part of our definitions). */
export const CLAUDE_CODE_FRAMING_TOKENS = 520;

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
  const naive = Math.ceil(r.tools.reduce((n, t) => n + t.chars, 0) / 4);
  const status =
    r.toolTotal < TOOL_TOKEN_AIM
      ? "within aim"
      : `${r.toolTotal - TOOL_TOKEN_AIM} over the ${TOOL_TOKEN_AIM} aim, under the ${TOOL_TOKEN_CEILING} ceiling`;
  console.log(`tools total: ~${r.toolTotal} tokens (${r.tools.length} tools) · ${status}`);
  console.log(`(naive chars/4 estimate: ~${naive} tokens)`);
  console.log(
    `instructions: ~${r.instructions} · prompt list: ~${r.prompts} · resource list: ~${r.resources} (lists are fetched on demand)`,
  );
  console.log(
    `Claude Code adds ~${CLAUDE_CODE_FRAMING_TOKENS} tokens of fixed framing per MCP server on top (measured).`,
  );
  if (r.toolTotal >= TOOL_TOKEN_CEILING) {
    console.error(`OVER CEILING: tool definitions grew past ${TOOL_TOKEN_CEILING} tokens`);
    process.exitCode = 1;
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("cli/tokens.ts")) main();
