/**
 * Phase 21.6 performance baseline.
 *
 *   pnpm bench [--profile small|medium|large] [--iterations N] [--regenerate]
 *              [--fixture-dir <path>] [--out-dir <path>]
 *
 * Generates (or reuses) a deterministic data root, then measures the paths the UI hits most:
 * startup / index rebuild, object list, search (FTS), due queues for review, object load.
 * HTTP-level paths run through Fastify `inject`, so routing, validation and JSON serialization
 * are included but the network is not. Writes a JSON and a Markdown report. No new dependencies.
 */
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { buildApp } from "../src/app.js";
import { createContext, type AppContext } from "../src/context.js";
import { generateFixture, PROFILES, readMeta, REFERENCE_NOW, type FixtureMeta } from "./fixture.js";

const { values } = parseArgs({
  options: {
    profile: { type: "string", default: "medium" },
    iterations: { type: "string", default: "30" },
    regenerate: { type: "boolean", default: false },
    "fixture-dir": { type: "string" },
    "out-dir": { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
  strict: true,
});

if (values.help) {
  console.log(
    "Usage: pnpm bench [--profile small|medium|large] [--iterations N] [--regenerate] [--fixture-dir <path>] [--out-dir <path>]",
  );
  process.exit(0);
}

const base = process.env.INIT_CWD ?? process.cwd();
const profile = values.profile ?? "medium";
if (!PROFILES[profile]) {
  console.error(`Unknown profile "${profile}". Use: ${Object.keys(PROFILES).join(", ")}`);
  process.exit(1);
}
const iterations = Math.max(3, Number(values.iterations) || 30);
const fixtureDir = path.resolve(
  base,
  values["fixture-dir"] ?? path.join(os.tmpdir(), `mnemo-bench-${profile}`),
);
const outDir = path.resolve(base, values["out-dir"] ?? "bench-results");
const log = (line: string) => console.log(line);

/* ------------------------------------------------------------------ stats */

interface Stat {
  name: string;
  samples: number;
  minMs: number;
  medianMs: number;
  p95Ms: number;
  maxMs: number;
  /** Response size for HTTP measurements. */
  bytes?: number;
  note?: string;
}

function summarize(name: string, times: number[], extra: { bytes?: number; note?: string } = {}) {
  const s = [...times].sort((a, b) => a - b);
  const at = (q: number) => s[Math.min(s.length - 1, Math.floor(q * s.length))] as number;
  const round = (n: number) => Math.round(n * 100) / 100;
  const stat: Stat = {
    name,
    samples: s.length,
    minMs: round(s[0] as number),
    medianMs: round(at(0.5)),
    p95Ms: round(at(0.95)),
    maxMs: round(s[s.length - 1] as number),
    ...extra,
  };
  return stat;
}

async function time(fn: () => unknown | Promise<unknown>): Promise<number> {
  const t = performance.now();
  await fn();
  return performance.now() - t;
}

/* ------------------------------------------------------------------ fixture */

let meta = readMeta(fixtureDir);
if (values.regenerate || !meta || meta.profile !== profile || meta.generator !== 1) {
  fs.rmSync(fixtureDir, { recursive: true, force: true });
  fs.mkdirSync(fixtureDir, { recursive: true });
  log(`Generating "${profile}" fixture in ${fixtureDir} ...`);
  meta = await generateFixture({ dataRoot: fixtureDir, profile, log });
  log(`  done in ${(meta.generationMs / 1000).toFixed(1)} s`);
} else {
  log(`Reusing fixture in ${fixtureDir} (use --regenerate to rebuild).`);
}
const fixture: FixtureMeta = meta;

function dirSize(dir: string): number {
  let total = 0;
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    total += e.isDirectory() ? dirSize(p) : fs.statSync(p).size;
  }
  return total;
}

const fixedNow = () => new Date(new Date(REFERENCE_NOW).getTime() + 3_600_000);
const results: Stat[] = [];
const push = (s: Stat) => {
  results.push(s);
  log(
    `  ${s.name.padEnd(46)} median ${String(s.medianMs).padStart(8)} ms   p95 ${String(s.p95Ms).padStart(8)} ms${s.bytes !== undefined ? `   ${(s.bytes / 1024).toFixed(1)} KiB` : ""}`,
  );
};

/* ------------------------------------------------------------------ startup */

log("Startup / index rebuild");
const startupRuns = Math.min(iterations, 5);
{
  // Restart: existing mnemo.db. load() always re-reads every file and rebuilds the file-derived
  // tables, so this is also the index rebuild cost.
  const times: number[] = [];
  for (let i = 0; i < startupRuns; i++) {
    times.push(
      await time(async () => {
        const c = await createContext({ dataRoot: fixtureDir, watch: false, now: fixedNow });
        await c.close();
      }),
    );
  }
  push(
    summarize("startup: existing db (createContext)", times, { note: "includes index rebuild" }),
  );
}
{
  // Fresh db: copy the files without mnemo.db, so the schema is created and everything indexed.
  const times: number[] = [];
  for (let i = 0; i < Math.min(startupRuns, 3); i++) {
    const copy = fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-bench-copy-"));
    fs.cpSync(fixtureDir, copy, {
      recursive: true,
      filter: (src) => !path.basename(src).startsWith("mnemo.db"),
    });
    times.push(
      await time(async () => {
        const c = await createContext({ dataRoot: copy, watch: false, now: fixedNow });
        await c.close();
      }),
    );
    fs.rmSync(copy, { recursive: true, force: true });
  }
  push(summarize("startup: no db (full rebuild, no review history)", times));
}

/* ------------------------------------------------------------------ http paths */

const ctx: AppContext = await createContext({ dataRoot: fixtureDir, watch: false, now: fixedNow });
const app = buildApp({ ctx });
await app.ready();

async function http(name: string, url: string, n = iterations, note?: string) {
  await app.inject({ method: "GET", url }); // warm-up (statement cache, JIT)
  const times: number[] = [];
  let bytes = 0;
  for (let i = 0; i < n; i++) {
    let res: Awaited<ReturnType<typeof app.inject>> | undefined;
    times.push(
      await time(async () => {
        res = await app.inject({ method: "GET", url });
      }),
    );
    if (res?.statusCode !== 200) {
      throw new Error(`${name}: ${url} -> ${res?.statusCode} ${res?.body.slice(0, 200)}`);
    }
    bytes = Buffer.byteLength(res.body);
  }
  push(summarize(name, times, { bytes, ...(note ? { note } : {}) }));
}

const wsIds = fixture.subjectIds;
const firstWs = wsIds[0] as string;
const heavyWs = fixture.largestDeck?.subjectId ?? firstWs;
const api = "/api";

log("Object list");
await http("list objects: one subject", `${api}/workspaces/${heavyWs}/objects`);
{
  const times: number[] = [];
  for (let i = 0; i < Math.min(iterations, 10); i++) {
    times.push(
      await time(async () => {
        for (const id of wsIds)
          await app.inject({ method: "GET", url: `${api}/workspaces/${id}/objects` });
      }),
    );
  }
  push(summarize(`list objects: all ${wsIds.length} subjects`, times, { note: "sequential" }));
}
await http("list workspaces", `${api}/workspaces`);

log("Search (FTS)");
const queries = ["mitosis", "enzyme protein", "latency", "photon entropy catalyst", "zzznomatch"];
{
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const q = queries[i % queries.length] as string;
    times.push(
      await time(() =>
        app.inject({ method: "GET", url: `${api}/search?q=${encodeURIComponent(q)}` }),
      ),
    );
  }
  push(summarize("search: objects, global", times, { note: `${queries.length} rotating queries` }));
}
{
  const times: number[] = [];
  for (let i = 0; i < iterations; i++) {
    const q = queries[i % queries.length] as string;
    times.push(
      await time(() =>
        app.inject({ method: "GET", url: `${api}/palette?q=${encodeURIComponent(q)}&limit=6` }),
      ),
    );
  }
  push(summarize("search: command palette (objects+items+sources)", times));
}
await http(
  "search: objects in one subject",
  `${api}/workspaces/${heavyWs}/search?q=${encodeURIComponent("enzyme protein")}`,
);

log("Due queue (review)");
await http(
  "due: one subject (limit 100)",
  `${api}/workspaces/${heavyWs}/due?limit=100&newLimit=20`,
);
await http(
  "due: one deck (limit 100)",
  `${api}/workspaces/${heavyWs}/due?limit=100&newLimit=20&objectId=${fixture.largestDeck?.objectId ?? ""}`,
);
await http("due: all subjects (limit 200)", `${api}/due?limit=200&newLimit=20`);
await http("stats overview", `${api}/stats/overview?newLimit=20`);
await http("weak items: one subject", `${api}/workspaces/${heavyWs}/weak?limit=20`);

log("Object load");
if (fixture.largestDeck) {
  await http(
    `get object: largest deck (${fixture.largestDeck.items} units)`,
    `${api}/workspaces/${fixture.largestDeck.subjectId}/objects/${fixture.largestDeck.objectId}`,
  );
  await http(
    "review state of that deck",
    `${api}/workspaces/${fixture.largestDeck.subjectId}/objects/${fixture.largestDeck.objectId}/srs`,
  );
}
{
  const objs = ctx.store.listObjects(heavyWs);
  const byType = new Map<string, string>();
  for (const o of objs) if (!byType.has(o.type)) byType.set(o.type, o.id);
  for (const type of ["mindmap", "sheet", "quiz", "vocab"]) {
    const id = byType.get(type);
    if (id) await http(`get object: ${type}`, `${api}/workspaces/${heavyWs}/objects/${id}`);
  }
}

await app.close();
await ctx.close();

/* ------------------------------------------------------------------ report */

const report = {
  generatedAt: new Date().toISOString(),
  profile,
  iterations,
  machine: {
    platform: process.platform,
    release: os.release(),
    cpu: os.cpus()[0]?.model ?? "unknown",
    cores: os.cpus().length,
    memGiB: Math.round(os.totalmem() / 2 ** 30),
    node: process.version,
  },
  fixture: { ...fixture, sizeMiB: Math.round((dirSize(fixtureDir) / 2 ** 20) * 10) / 10 },
  results,
};

fs.mkdirSync(outDir, { recursive: true });
const jsonFile = path.join(outDir, `bench-${profile}.json`);
const mdFile = path.join(outDir, `bench-${profile}.md`);
fs.writeFileSync(jsonFile, `${JSON.stringify(report, null, 2)}\n`);

const c = fixture.counts;
const md = [
  `# Mnemo benchmark: ${profile}`,
  "",
  `- Date: ${report.generatedAt}`,
  `- Machine: ${report.machine.cpu} (${report.machine.cores} cores, ${report.machine.memGiB} GiB), ${report.machine.platform} ${report.machine.release}, Node ${report.machine.node}`,
  `- Fixture: ${c.subjects} subjects, ${c.objects} objects, ${c.items} review units, ${c.reviews} reviews, ${c.chats} chats (${c.messages} messages), ${report.fixture.sizeMiB} MiB on disk`,
  `- Iterations per measurement: ${iterations} (startup: fewer)`,
  "",
  "| Measurement | Samples | Min ms | Median ms | p95 ms | Max ms | Payload KiB | Note |",
  "| --- | ---: | ---: | ---: | ---: | ---: | ---: | --- |",
  ...results.map(
    (s) =>
      `| ${s.name} | ${s.samples} | ${s.minMs} | ${s.medianMs} | ${s.p95Ms} | ${s.maxMs} | ${s.bytes !== undefined ? (s.bytes / 1024).toFixed(1) : ""} | ${s.note ?? ""} |`,
  ),
  "",
].join("\n");
fs.writeFileSync(mdFile, md);
log(`\nReports: ${jsonFile}\n         ${mdFile}`);
