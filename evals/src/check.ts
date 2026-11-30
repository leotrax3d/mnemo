import {
  itemCount,
  lintObject,
  walkMindmap,
  type LearningObject,
  type MindmapNode,
} from "@mnemo/core";
import type { EvalCase } from "./case.js";
import type { CaseEnv } from "./env.js";
import type { RunRecord } from "./shared.js";

export interface CaseMetrics {
  toolCalls: number;
  toolErrors: number;
  /** Error results followed by another call of the same tool. */
  retries: number;
  newObjects: number;
  newItems: number;
  /** Lowest lint score among new and edited objects; null if none. */
  lint: number | null;
  /** input + cache writes + output: what a run without prompt caching would cost. */
  tokens: number;
  /** All input incl. cache reads, plus output. */
  tokensTotal: number;
}

export interface CaseResult {
  id: string;
  skill: string;
  pass: boolean;
  failures: string[];
  metrics: CaseMetrics;
  run: RunRecord;
}

function items(obj: LearningObject): Record<string, unknown>[] {
  switch (obj.type) {
    case "deck":
      return obj.cards;
    case "vocab":
      return obj.entries;
    case "sheet":
      return obj.sections;
    case "quiz":
      return obj.questions;
    case "animation":
      return obj.steps;
    case "image_occlusion":
      return obj.masks;
    case "math_generator":
      return obj.templates;
    case "mindmap": {
      const out: MindmapNode[] = [];
      walkMindmap(obj.root, (n) => out.push(n));
      return out as unknown as Record<string, unknown>[];
    }
  }
}

function parentOf(root: MindmapNode, id: string): string | undefined {
  let found: string | undefined;
  walkMindmap(root, (n) => {
    if (n.children.some((c) => c.id === id)) found = n.id;
  });
  return found;
}

export function checkCase(c: EvalCase, env: CaseEnv, run: RunRecord): CaseResult {
  const e = c.expect;
  const f: string[] = [];
  if (run.error) f.push(run.error);

  const called = new Set(run.toolCalls.map((t) => t.name));
  for (const t of e.requiredTools) if (!called.has(t)) f.push(`did not call ${t}`);
  for (const t of e.forbiddenTools) if (called.has(t)) f.push(`called forbidden ${t}`);

  const errors = run.toolCalls.filter((t) => !t.ok);
  const retries = run.toolCalls.filter(
    (t, i) => !t.ok && run.toolCalls.slice(i + 1).some((n) => n.name === t.name),
  ).length;
  if (errors.length > e.maxToolErrors) {
    f.push(
      `${errors.length} tool errors (max ${e.maxToolErrors}): ${errors
        .map((x) => x.error)
        .join(" | ")
        .slice(0, 300)}`,
    );
  }

  const all = env.objects();
  const fresh = all.filter((o) => !env.before.has(o.id));
  const edited = all.filter((o) => env.before.has(o.id) && env.before.get(o.id) !== o.updatedAt);
  if (e.maxNewObjects !== undefined && fresh.length > e.maxNewObjects) {
    f.push(`created ${fresh.length} objects (max ${e.maxNewObjects})`);
  }

  let newItems: number;
  if (e.creates) {
    const ofType = fresh.filter((o) => o.type === e.creates?.type);
    newItems = ofType.reduce((n, o) => n + itemCount(o), 0);
    if (ofType.length === 0) f.push(`no new ${e.creates.type}`);
    else if (newItems < e.creates.min || newItems > e.creates.max) {
      f.push(`${newItems} items in new ${e.creates.type} (want ${e.creates.min}-${e.creates.max})`);
    }
    const newList = ofType.flatMap(items);
    for (const [kind, min] of Object.entries(e.minKinds ?? {})) {
      const n = newList.filter((it) => it.kind === kind).length;
      if (n < min) f.push(`${n} ${kind} items (want ≥ ${min})`);
    }
    for (const [field, rate] of Object.entries(e.fieldRate ?? {})) {
      const have = newList.filter((it) => it[field] !== undefined && it[field] !== "").length;
      const share = newList.length ? have / newList.length : 0;
      if (share < rate)
        f.push(`${Math.round(share * 100)}% of items have ${field} (want ≥ ${rate * 100}%)`);
    }
    for (const [field, want] of Object.entries(e.objectFields ?? {})) {
      const bad = ofType.filter((o) => (o as unknown as Record<string, unknown>)[field] !== want);
      if (bad.length)
        f.push(
          `${field} is ${JSON.stringify((bad[0] as unknown as Record<string, unknown>)[field])} (want ${JSON.stringify(want)})`,
        );
    }
  } else {
    newItems = fresh.reduce((n, o) => n + itemCount(o), 0);
  }

  if (e.pluginCreates) {
    const want = e.pluginCreates;
    const made = env.pluginObjects(want.plugin);
    if (made.length === 0) f.push(`no new ${want.plugin} object`);
    for (const { data } of made) {
      const list = (data as Record<string, unknown>)[want.items];
      const n = Array.isArray(list) ? list.length : 0;
      newItems += n;
      if (n < want.min || n > want.max)
        f.push(`${n} ${want.items} in new ${want.plugin} (want ${want.min}-${want.max})`);
    }
  }

  if (e.citesSource && env.sourceId) {
    const uncited = fresh.filter((o) => !o.sourceRefs.some((r) => r.sourceId === env.sourceId));
    if (uncited.length) f.push(`${uncited.length} new object(s) without sourceRefs to the source`);
  }

  for (const want of e.edits) {
    const obj = all.find((o) => o.id === want.id);
    if (!obj) f.push(`${want.id} is gone`);
    else if (!edited.includes(obj)) f.push(`${want.id} was not edited`);
    else {
      const n = itemCount(obj);
      if (n < want.min || n > want.max)
        f.push(`${want.id} has ${n} items (want ${want.min}-${want.max})`);
    }
  }
  for (const id of e.unchanged) {
    const obj = all.find((o) => o.id === id);
    if (!obj) f.push(`${id} was deleted`);
    else if (env.before.get(id) !== obj.updatedAt) f.push(`${id} was modified`);
  }

  if (e.mindmap) {
    const map = all.find((o) => o.id === e.mindmap?.id);
    if (map?.type !== "mindmap") f.push(`${e.mindmap.id} missing`);
    else {
      for (const [node, parent] of Object.entries(e.mindmap.parents)) {
        const p = parentOf(map.root, node);
        if (p !== parent) f.push(`node ${node} is under ${p ?? "nothing"} (want ${parent})`);
      }
      const labels = new Map<string, string>();
      walkMindmap(map.root, (n) => labels.set(n.id, n.label));
      for (const [node, label] of Object.entries(e.mindmap.labels)) {
        if (labels.get(node) !== label)
          f.push(`node ${node} label is "${labels.get(node) ?? ""}" (want "${label}")`);
      }
    }
  }

  const linted = [...fresh, ...edited];
  const lint = linted.length
    ? Math.min(
        ...linted.map(
          (o) =>
            lintObject(o, { expectSourceRefs: Boolean(env.sourceId) && fresh.includes(o) }).score,
        ),
      )
    : null;
  if (e.minLint !== undefined && lint !== null && lint < e.minLint) {
    const worst = linted
      .map((o) => lintObject(o, { expectSourceRefs: Boolean(env.sourceId) && fresh.includes(o) }))
      .sort((a, b) => a.score - b.score)[0];
    f.push(
      `lint ${lint} < ${e.minLint}: ${worst?.findings
        .map((x) => `${x.path} ${x.message}`)
        .join("; ")
        .slice(0, 300)}`,
    );
  }

  const reply = run.reply.toLowerCase();
  for (const s of e.replyIncludes)
    if (!reply.includes(s.toLowerCase())) f.push(`reply lacks "${s}"`);

  const t = run.tokens;
  const tokens = t.input + t.cacheWrite + t.output;
  if (e.maxTokens !== undefined && tokens > e.maxTokens)
    f.push(`${tokens} tokens (max ${e.maxTokens})`);

  return {
    id: c.id,
    skill: c.skill,
    pass: f.length === 0,
    failures: f,
    metrics: {
      toolCalls: run.toolCalls.length,
      toolErrors: errors.length,
      retries,
      newObjects: fresh.length,
      newItems,
      lint,
      tokens,
      tokensTotal: t.input + t.cacheRead + t.cacheWrite + t.output,
    },
    run,
  };
}
