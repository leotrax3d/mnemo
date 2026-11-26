import fs from "node:fs";
import path from "node:path";
import { REPORTS_DIR } from "./case.js";
import type { CaseResult } from "./check.js";

export interface ReportMeta {
  provider: string;
  model: string;
  date: string;
  agentVersion?: string;
  toolTokens: number;
}

export interface Summary {
  cases: number;
  passed: number;
  toolCalls: number;
  toolErrors: number;
  retries: number;
  avgLint: number | null;
  tokens: number;
  tokensTotal: number;
  costUsd: number;
  durationMs: number;
}

export function summarize(results: CaseResult[]): Summary {
  const lints = results.map((r) => r.metrics.lint).filter((l): l is number => l !== null);
  const sum = (f: (r: CaseResult) => number) => results.reduce((n, r) => n + f(r), 0);
  return {
    cases: results.length,
    passed: results.filter((r) => r.pass).length,
    toolCalls: sum((r) => r.metrics.toolCalls),
    toolErrors: sum((r) => r.metrics.toolErrors),
    retries: sum((r) => r.metrics.retries),
    avgLint: lints.length ? Math.round(lints.reduce((a, b) => a + b, 0) / lints.length) : null,
    tokens: sum((r) => r.metrics.tokens),
    tokensTotal: sum((r) => r.metrics.tokensTotal),
    costUsd: Math.round(sum((r) => r.run.costUsd ?? 0) * 100) / 100,
    durationMs: sum((r) => r.run.durationMs),
  };
}

const k = (n: number) =>
  n >= 10_000 ? `${Math.round(n / 1000)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
const esc = (s: string) => s.replace(/\|/g, "\\|").replace(/\n/g, " ");

function delta(now: number, then: number | undefined, fmt = (n: number) => String(n)): string {
  if (then === undefined) return "";
  const d = now - then;
  return d === 0 ? " (±0)" : ` (${d > 0 ? "+" : ""}${fmt(d)})`;
}

export function renderReport(meta: ReportMeta, results: CaseResult[], baseline?: Summary): string {
  const s = summarize(results);
  const lines = [
    `# Mnemo evals · ${meta.provider} · ${meta.model}`,
    "",
    `- Date: ${meta.date}${meta.agentVersion ? ` · agent ${meta.agentVersion}` : ""}`,
    `- Tool definitions: ~${meta.toolTokens} tokens (\`pnpm mcp:tokens\`)`,
    `- **Passed: ${s.passed}/${s.cases}**${delta(s.passed, baseline?.passed)}`,
    `- Tool calls: ${s.toolCalls} · errors: ${s.toolErrors}${delta(s.toolErrors, baseline?.toolErrors)} · retries: ${s.retries}${delta(s.retries, baseline?.retries)}`,
    `- Avg lint score: ${s.avgLint ?? "n/a"}${s.avgLint !== null && baseline?.avgLint ? delta(s.avgLint, baseline.avgLint) : ""}`,
    `- Tokens (input + cache writes + output): ${k(s.tokens)}${delta(s.tokens, baseline?.tokens, k)} · incl. cache reads: ${k(s.tokensTotal)}`,
    ...(s.costUsd
      ? [`- Reported cost: $${s.costUsd.toFixed(2)} · time: ${Math.round(s.durationMs / 1000)} s`]
      : [`- Time: ${Math.round(s.durationMs / 1000)} s`]),
    ...(baseline ? ["", "Deltas in parentheses compare with the baseline report."] : []),
    "",
    "| case | skill | result | tools | errors | retries | items | lint | tokens | total | time |",
    "|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|",
    ...results.map((r) => {
      const m = r.metrics;
      return `| ${r.id} | ${r.skill} | ${r.pass ? "pass" : "**FAIL**"} | ${m.toolCalls} | ${m.toolErrors} | ${m.retries} | ${m.newItems} | ${m.lint ?? "-"} | ${k(m.tokens)} | ${k(m.tokensTotal)} | ${Math.round(r.run.durationMs / 1000)} s |`;
    }),
  ];
  const failed = results.filter((r) => !r.pass);
  if (failed.length) {
    lines.push("", "## Failures", "");
    for (const r of failed) lines.push(`- **${r.id}**: ${esc(r.failures.join("; "))}`);
  }
  lines.push("", "## Tool sequences", "");
  for (const r of results) {
    const seq = r.run.toolCalls.map((t) => (t.ok ? t.name : `${t.name}✗`)).join(" → ") || "(none)";
    lines.push(`- ${r.id}: ${seq}`);
  }
  const errs = results.flatMap((r) =>
    r.run.toolCalls.filter((t) => !t.ok).map((t) => `${r.id} · ${t.name}: ${t.error ?? ""}`),
  );
  if (errs.length) {
    lines.push("", "## Tool errors (what the agent saw)", "");
    for (const e of errs) lines.push(`- ${esc(e)}`);
  }
  return `${lines.join("\n")}\n`;
}

export function slug(s: string): string {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export function writeReport(
  meta: ReportMeta,
  results: CaseResult[],
  opts: { baseline: boolean; name?: string },
): { file: string; baselineFile?: string } {
  fs.mkdirSync(REPORTS_DIR, { recursive: true });
  const baseName = `baseline-${slug(meta.provider)}`;
  const prev = readSummary(path.join(REPORTS_DIR, `${baseName}.json`));
  const md = renderReport(meta, results, opts.baseline ? undefined : prev);
  const json = JSON.stringify(
    {
      meta,
      summary: summarize(results),
      cases: results.map(({ run, ...r }) => ({
        ...r,
        model: run.model,
        toolCalls: run.toolCalls,
        tokens: run.tokens,
        turns: run.turns,
        durationMs: run.durationMs,
        costUsd: run.costUsd,
      })),
    },
    null,
    2,
  );
  const name = opts.name ?? `${meta.date.slice(0, 10)}-${slug(meta.provider)}-${slug(meta.model)}`;
  const file = path.join(REPORTS_DIR, `${name}.md`);
  fs.writeFileSync(file, md);
  fs.writeFileSync(file.replace(/\.md$/, ".json"), `${json}\n`);
  if (!opts.baseline) return { file };
  const baselineFile = path.join(REPORTS_DIR, `${baseName}.md`);
  fs.writeFileSync(baselineFile, md);
  fs.writeFileSync(baselineFile.replace(/\.md$/, ".json"), `${json}\n`);
  return { file, baselineFile };
}

function readSummary(file: string): Summary | undefined {
  try {
    return (JSON.parse(fs.readFileSync(file, "utf8")) as { summary: Summary }).summary;
  } catch {
    return undefined;
  }
}
