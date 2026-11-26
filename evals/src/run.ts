/**
 * pnpm evals --provider claude-code|codex|ollama:<model> [--model <m>] [--case <substring>]
 *             [--concurrency <n>] [--timeout <s>] [--baseline] [--ollama-host <url>]
 *
 * Runs each case against a fresh in-process Mnemo with a real agent, checks tool usage, output
 * and lint, and writes evals/reports/<date>-<provider>-<model>.md (+ .json). --baseline also
 * writes baseline-<provider>.md, which later runs compare against. Not part of CI: needs agents.
 */
import { spawnSync } from "node:child_process";
import path from "node:path";
import { tokenReport } from "@mnemo/mcp";
import { loadCases, type EvalCase } from "./case.js";
import { checkCase, type CaseResult } from "./check.js";
import { prepareCase } from "./env.js";
import { runClaudeCode } from "./providers/claude-code.js";
import { codexUnavailableReason } from "./providers/codex.js";
import { checkOllamaModel, runOllama } from "./providers/ollama.js";
import { summarize, writeReport } from "./report.js";
import type { RunRecord } from "./shared.js";

interface Args {
  provider: string;
  model?: string;
  filter?: string;
  concurrency: number;
  timeoutS: number;
  baseline: boolean;
  ollamaHost: string;
}

function parseArgs(argv: string[]): Args {
  const out: Args = {
    provider: "",
    concurrency: 3,
    timeoutS: 420,
    baseline: false,
    ollamaHost: process.env.OLLAMA_HOST ?? "http://127.0.0.1:11434",
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const v = () => {
      const next = argv[++i];
      if (next === undefined) throw new Error(`${a} needs a value`);
      return next;
    };
    if (a === "--provider") out.provider = v();
    else if (a === "--model") out.model = v();
    else if (a === "--case") out.filter = v();
    else if (a === "--concurrency") out.concurrency = Math.max(1, Number(v()));
    else if (a === "--timeout") out.timeoutS = Number(v());
    else if (a === "--baseline") out.baseline = true;
    else if (a === "--ollama-host") out.ollamaHost = v();
    else if (a === "--") continue;
    else throw new Error(`unknown argument "${a ?? ""}"`);
  }
  if (!/^(claude-code|codex|ollama:.+)$/.test(out.provider)) {
    throw new Error("--provider must be claude-code, codex or ollama:<model>");
  }
  return out;
}

async function pool<T, R>(items: T[], n: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array<R>(items.length);
  let next = 0;
  await Promise.all(
    Array.from({ length: Math.min(n, items.length) }, async () => {
      while (next < items.length) {
        const i = next++;
        out[i] = await fn(items[i] as T);
      }
    }),
  );
  return out;
}

async function runCase(c: EvalCase, args: Args): Promise<CaseResult> {
  const env = await prepareCase(c);
  try {
    let run: RunRecord;
    const timeoutMs = args.timeoutS * 1000;
    if (args.provider === "claude-code") {
      run = await runClaudeCode(env, { model: args.model, timeoutMs });
    } else {
      run = await runOllama(c, env, {
        model: args.provider.slice("ollama:".length),
        host: args.ollamaHost,
        timeoutMs,
      });
    }
    const result = checkCase(c, env, run);
    const m = result.metrics;
    console.log(
      `${result.pass ? "pass" : "FAIL"}  ${c.id.padEnd(26)} tools ${m.toolCalls} · errors ${m.toolErrors} · lint ${m.lint ?? "-"} · ${Math.round(run.durationMs / 1000)} s${result.pass ? "" : `\n      ${result.failures.join("\n      ")}`}`,
    );
    return result;
  } finally {
    await env.dispose();
  }
}

async function main(): Promise<void> {
  const args = parseArgs(process.argv.slice(2));
  if (args.provider === "codex") {
    console.error(codexUnavailableReason());
    process.exit(2);
  }
  let agentVersion: string | undefined;
  if (args.provider === "claude-code") {
    const v = spawnSync("claude", ["--version"], { encoding: "utf8", windowsHide: true });
    if (v.status !== 0) {
      console.error("claude CLI not found or not logged in");
      process.exit(2);
    }
    agentVersion = v.stdout.trim();
  } else {
    await checkOllamaModel({
      model: args.provider.slice("ollama:".length),
      host: args.ollamaHost,
      timeoutMs: 10_000,
    });
  }
  const cases = loadCases(args.filter);
  if (cases.length === 0) throw new Error(`no case matches "${args.filter ?? ""}"`);
  console.log(`${cases.length} case(s) · ${args.provider} · concurrency ${args.concurrency}`);
  const results = await pool(cases, args.concurrency, (c) => runCase(c, args));
  const model = results.find((r) => r.run.model)?.run.model ?? args.model ?? args.provider;
  const { file, baselineFile } = writeReport(
    {
      provider: args.provider.startsWith("ollama:") ? "ollama" : args.provider,
      model,
      date: new Date().toISOString(),
      ...(agentVersion ? { agentVersion } : {}),
      toolTokens: tokenReport().toolTotal,
    },
    results,
    { baseline: args.baseline && !args.filter },
  );
  const s = summarize(results);
  console.log(
    `\n${s.passed}/${s.cases} passed · report: ${path.relative(process.cwd(), file)}${baselineFile ? ` · baseline: ${path.relative(process.cwd(), baselineFile)}` : ""}`,
  );
  if (s.passed < s.cases) process.exitCode = 1;
}

main().catch((err: unknown) => {
  console.error((err as Error).message);
  process.exit(2);
});
