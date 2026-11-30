import type { Page, WebSocketRoute } from "@playwright/test";
import fs from "node:fs";
import {
  LearningObjectSchema,
  addItems,
  itemCount,
  removeItems,
  updateItems,
  type LearningObject,
} from "@mnemo/core";

/** A tiny in-memory Mnemo API for UI tests (no server, no agent). */
export interface MockApi {
  /** Resolves once the app's event socket is connected; returns the newest one (StrictMode opens two). */
  socket: Promise<() => WebSocketRoute>;
  sent: { text: string; action?: { name: string }; sources?: string[] }[];
  /** Ingest requests: uploaded file name + size + content type, or a URL. */
  uploads: { name: string; bytes: number; contentType: string }[];
  /** Job ids whose cancel route was called. */
  cancelled: string[];
  /** Makes the Photosynthesis deck exist (as if an agent created it). */
  addDeck(): void;
  /** POST /reviews bodies, in order. */
  reviews: { itemId: string; direction: string; grade: string }[];
  /** Item patch requests: method + body. */
  patches: { method: string; body: unknown }[];
  /** POST /tutor bodies. */
  tutorCalls: { objectId: string; itemId: string; answer?: string; provider?: string }[];
  /** Headers of write requests (to check the CSRF header). */
  writeHeaders: Record<string, string>[];
  /** Wrong answers reported for confusion detection. */
  confusionReports: string[];
  feynmanCalls: { topic: string; explanation: string }[];
  /** Objects created through POST /objects (New object dialog), by id. */
  created: Map<string, LearningObject>;
}

/** A real PNG for asset routes. */
const PNG = fs.readFileSync(new URL("../src/dev/assets/cell-demo.png", import.meta.url));

/** An ingest job as the server returns it; tests move it along with `ingest.job` events. */
export function ingestJob(
  id: string,
  name: string,
  kind: string,
  patch: Record<string, unknown> = {},
) {
  return {
    id,
    workspaceId: "ws1",
    name,
    kind,
    status: "queued",
    stage: "Waiting",
    sources: [],
    objects: [],
    warnings: [],
    createdAt: "2026-11-27T09:00:00Z",
    ...patch,
  };
}

/** Stats overview: 12 weeks with a few active days, a 5-day streak; `reviewed` counts today. */
export function overview(reviewed: number, cards: number) {
  const start = Date.UTC(2026, 8, 4); // 84 days ending 2026-11-26
  const heatmap = Array.from({ length: 84 }, (_, i) => {
    const day = new Date(start + i * 86_400_000).toISOString().slice(0, 10);
    return { day, reviews: i === 83 ? reviewed : i % 3 === 0 ? (i % 7) * 4 : 0 };
  });
  const due = Math.max(0, cards - reviewed);
  return {
    streak: 5,
    bestStreak: 19,
    today: { due: 0, newCount: due, reviewed },
    retention: 0.91,
    heatmap,
    forecast: heatmap.slice(-7).map((d, i) => ({ day: d.day, due: [due, 4, 0, 7, 2, 0, 9][i] })),
    workspaces: [
      {
        id: "ws1",
        name: "Biology",
        color: "emerald",
        due: 0,
        newCount: due,
        reviewedToday: reviewed,
      },
    ],
  };
}

/** A three-card deck for review tests. */
export const REVIEW_DECK = {
  id: "deck1",
  type: "deck",
  title: "Photosynthesis",
  tags: [],
  sourceRefs: [],
  createdAt: "2026-11-27T09:00:00Z",
  updatedAt: "2026-11-27T09:00:00Z",
  cards: [
    { id: "c1", kind: "basic", front: "Which pigment absorbs light?", back: "Chlorophyll" },
    {
      id: "c2",
      kind: "basic",
      front: "Where do the light reactions run?",
      back: "Thylakoid membrane",
    },
    { id: "c3", kind: "cloze", front: "The Calvin cycle fixes {{c1::CO2}}.", back: "" },
  ],
};

const WS = {
  id: "ws1",
  name: "Biology",
  color: "emerald",
  createdAt: "2026-11-27T09:00:00Z",
  slug: "biology",
};
const DECK = {
  id: "deck1",
  type: "deck",
  title: "Photosynthesis",
  tags: [],
  sourceRefs: [],
  createdAt: "2026-11-27T09:00:00Z",
  updatedAt: "2026-11-27T09:00:00Z",
  cards: [{ id: "c1", kind: "basic", front: "Which pigment absorbs light?", back: "Chlorophyll" }],
};

const EXAM = {
  id: "exam1",
  workspaceId: "ws1",
  durationMin: 10,
  createdAt: "2026-11-28T09:00:00Z",
  missing: ["vocab"],
  questions: [
    {
      id: "deck1.c1",
      part: "cards",
      objectId: "deck1",
      itemId: "c1",
      topic: "Photosynthesis",
      prompt: "Which pigment absorbs light?",
      answer: "Chlorophyll",
    },
    {
      id: "quiz1.q1",
      part: "quiz",
      objectId: "quiz1",
      itemId: "q1",
      topic: "Quiz",
      kind: "truefalse",
      prompt: "Plants make oxygen.",
      answer: true,
    },
    {
      id: "anim1.order",
      part: "timeline",
      objectId: "anim1",
      itemId: "order",
      topic: "Light reactions",
      prompt: "Light reactions",
      items: ["Electron transport", "Light absorbed", "ATP made"],
      answer: [1, 0, 2],
    },
  ],
};

const SETUP_TASK = {
  id: "task1",
  kind: "install",
  label: "npm install -g @openai/codex",
  status: "done",
  progress: 1,
  log: ["added 1 package"],
  startedAt: "2026-11-28T09:00:00Z",
};

const DIAGNOSTICS = {
  version: "0.2.0",
  createdAt: "2026-11-28T09:00:00Z",
  checks: [
    { id: "node", label: "Node.js", status: "ok", detail: "v22.20.0" },
    {
      id: "agent:codex",
      label: "Codex",
      status: "fail",
      detail: "Not installed, but it's your default agent.",
      fix: "npm install -g @openai/codex",
      action: { kind: "install", provider: "codex" },
    },
  ],
};

const PROVIDERS = {
  defaultProvider: "claude-code",
  providers: [
    {
      id: "claude-code",
      label: "Claude Code",
      kind: "cli",
      available: true,
      version: "2.1.332",
      note: "Logged in",
      models: ["sonnet", "opus"],
      setup: ["Install Claude Code: `npm install -g @anthropic-ai/claude-code`"],
      capabilities: { vision: true, tools: true, resume: true },
      checkedAt: "2026-11-27T09:00:00Z",
    },
    {
      id: "ollama",
      label: "Ollama",
      kind: "local",
      available: false,
      note: "Not running at http://127.0.0.1:11434",
      models: [],
      host: "http://127.0.0.1:11434",
      setup: ["Install Ollama from ollama.com and start it: `ollama serve`"],
      capabilities: { vision: false, tools: true, resume: false },
      checkedAt: "2026-11-27T09:00:00Z",
    },
  ],
};

export async function mockApi(
  page: Page,
  opts: {
    withDeck?: boolean;
    deck?: typeof REVIEW_DECK;
    /** Simulate a remote device that still has to log in (password "correct horse battery"). */
    remoteLogin?: boolean;
    /** Setup wizard not finished yet: it opens on load. */
    firstRun?: boolean;
    /** deck1's first card is often confused with another card. */
    confusions?: boolean;
    /** Learning-mode attempt summaries in the stats overview. */
    pluginAttempts?: { plugin: string; attempts: number; correct: number; total: number }[];
  } = {},
): Promise<MockApi> {
  let authenticated = !opts.remoteLogin;
  let plan: Record<string, unknown> | null = null;
  const confusionPairs: Record<string, unknown>[] = opts.confusions
    ? [
        {
          a: {
            objectId: "deck1",
            itemId: "c1",
            label: "Which pigment absorbs light?",
            answer: "Chlorophyll",
          },
          b: {
            objectId: "deck1",
            itemId: "c9",
            label: "Which pigment is orange?",
            answer: "Carotene",
          },
          count: 3,
          lastAt: "2026-11-28T09:00:00Z",
        },
      ]
    : [];
  const confusionReports: string[] = [];
  const feynmanCalls: { topic: string; explanation: string }[] = [];
  const examResults: Record<string, unknown>[] = [];
  const setup = {
    completed: !opts.firstRun,
    dataRoot: "C:\\Users\\me\\Mnemo",
    nextDataRoot: "C:\\Users\\me\\Mnemo",
    suggestedDataRoot: "C:\\Users\\me\\Documents\\Mnemo Data",
    dataRootFromEnv: false,
    restartNeeded: false,
    autoApprove: false,
    platform: "win32",
    local: true,
    recommendedOllamaModel: "qwen3:8b",
  };
  const remote = {
    enabled: false,
    active: opts.remoteLogin === true,
    restartNeeded: false,
    passwordSet: opts.remoteLogin === true,
    host: "127.0.0.1",
    port: 4321,
    urls: opts.remoteLogin ? ["https://mnemo.example.com"] : [],
    devices: [] as {
      id: string;
      label: string;
      createdAt: string;
      lastSeen: string;
      current: boolean;
    }[],
  };
  const writeHeaders: Record<string, string>[] = [];
  const sent: MockApi["sent"] = [];
  let deck = opts.deck ?? DECK;
  const objects: (typeof DECK)[] = opts.withDeck || opts.deck ? [deck] : [];
  const reviews: MockApi["reviews"] = [];
  const patches: MockApi["patches"] = [];
  const tutorCalls: MockApi["tutorCalls"] = [];
  let session: { id: string; title: string } | null = null;
  const entries: unknown[] = [];
  const uploads: MockApi["uploads"] = [];
  const cancelled: string[] = [];
  const created = new Map<string, LearningObject>();

  let latest: WebSocketRoute | null = null;
  let resolveSocket!: (get: () => WebSocketRoute) => void;
  const socket = new Promise<() => WebSocketRoute>((r) => (resolveSocket = r));
  await page.routeWebSocket(/\/api\/events$/, (ws) => {
    latest = ws;
    resolveSocket(() => latest as WebSocketRoute);
  });

  await page.route("**/api/**", async (route) => {
    const url = new URL(route.request().url());
    const method = route.request().method();
    const path = url.pathname.replace(/^\/api/, "");
    const json = (body: unknown, status = 200) => route.fulfill({ status, json: body });
    if (method !== "GET") writeHeaders.push(route.request().headers());
    if (path === "/auth/status")
      return json(
        opts.remoteLogin
          ? {
              remote: true,
              local: false,
              authenticated,
              ...(authenticated ? { csrf: "csrf-1" } : {}),
            }
          : { remote: false, local: true, authenticated: true },
      );
    if (path === "/auth/login" && method === "POST") {
      const { password } = route.request().postDataJSON() as { password: string };
      if (password !== "correct horse battery") return json({ error: "wrong password" }, 401);
      authenticated = true;
      return json({ ok: true, csrf: "csrf-1" });
    }
    if (!authenticated) return json({ error: "login required" }, 401);
    if (path === "/subject-structure" && method === "GET") return json(null);
    if (path === "/remote" && method === "GET") return json(remote);
    if (path === "/remote" && method === "PUT") {
      const body = route.request().postDataJSON() as { enabled?: boolean; password?: string };
      if (body.enabled === true) return json({ error: "Use a managed HTTPS proxy" }, 400);
      if (body.password) remote.passwordSet = true;
      if (body.enabled === false) {
        remote.enabled = false;
        remote.restartNeeded = false;
      }
      return json(remote);
    }
    if (path === "/setup" && method === "GET") return json(setup);
    if (path === "/setup" && method === "PUT") {
      const body = route.request().postDataJSON() as Partial<typeof setup> & { dataDir?: string };
      if (body.completed !== undefined) setup.completed = body.completed;
      if (body.autoApprove !== undefined) setup.autoApprove = body.autoApprove;
      if (body.dataDir) {
        setup.nextDataRoot = body.dataDir;
        setup.restartNeeded = body.dataDir !== setup.dataRoot;
      }
      return json(setup);
    }
    if (path === "/setup/install" && method === "POST")
      return json({ ...SETUP_TASK, status: "running" }, 202);
    if (path === "/setup/tasks/task1") return json(SETUP_TASK);
    if (path === "/setup/test" && method === "POST")
      return json({
        ok: true,
        toolCalled: true,
        ms: 2400,
        message: "The agent answered and used Mnemo's tools.",
      });
    if (path === "/diagnostics") return json(DIAGNOSTICS);
    if (path === "/workspaces/ws1/sample" && method === "POST") return json({ id: "deck9" }, 201);
    if (path === "/workspaces" && method === "POST") return json(WS, 201);
    if (path === "/remote/pairing")
      return json({ code: "K7QX-M2PA", expiresAt: new Date(Date.now() + 600_000).toISOString() });
    const sessionDto = () => ({
      ...session,
      workspaceId: "ws1",
      provider: "claude-code",
      model: null,
      createdAt: "2026-11-27T09:00:00Z",
      updatedAt: "2026-11-27T09:00:00Z",
      running: false,
    });
    if (path === "/workspaces") return json([WS]);
    if (path === "/providers") return json(PROVIDERS);
    if (path === "/plugins" && method === "GET") return json([]);
    if (path === "/palette") {
      const q = (url.searchParams.get("q") ?? "").toLowerCase();
      const items = deck.cards
        .filter((c) => `${c.front} ${c.back}`.toLowerCase().includes(q))
        .map((c) => ({
          workspaceId: "ws1",
          objectId: deck.id,
          objectTitle: deck.title,
          type: "deck",
          itemId: c.id,
          snippet: c.front,
        }));
      const sources = "thylakoid".includes(q)
        ? [
            {
              workspaceId: "ws1",
              sourceId: "src1",
              title: "Leaf notes",
              chunk: 0,
              snippet: "The **thylakoid** membrane…",
            },
          ]
        : [];
      return json({ objects: [], items, sources });
    }
    if (path === "/workspaces/ws1/assets" && method === "POST")
      return json({ asset: "img1.png", width: 640, height: 400 }, 201);
    if (path.startsWith("/workspaces/ws1/assets/"))
      return route.fulfill({ status: 200, contentType: "image/png", body: PNG });
    if (path === "/workspaces/ws1/objects" && method === "POST") {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      const id = `new${created.size + 1}`;
      const stamp = "2026-11-28T09:00:00.000Z";
      const res = LearningObjectSchema.safeParse({
        ...body,
        id,
        createdAt: stamp,
        updatedAt: stamp,
        ...(body.type === "mindmap" ? { root: { ...(body.root as object), id: "root" } } : {}),
      });
      if (!res.success) return json({ error: res.error.issues[0]?.message ?? "invalid" }, 400);
      created.set(id, res.data);
      return json(res.data, 201);
    }
    if (path === "/workspaces/ws1/objects") {
      return json([
        ...objects.map((o) => ({
          id: o.id,
          type: o.type,
          title: o.title,
          tags: [],
          itemCount: o.cards.length,
          updatedAt: o.updatedAt,
          quality: 100,
        })),
        ...[...created.values()].map((o) => ({
          id: o.id,
          type: o.type,
          title: o.title,
          tags: [],
          itemCount: itemCount(o),
          updatedAt: o.updatedAt,
          quality: 100,
        })),
      ]);
    }
    const createdMatch = /^\/workspaces\/ws1\/objects\/(new\d+)(\/.*)?$/.exec(path);
    if (createdMatch) {
      const id = createdMatch[1] ?? "";
      const rest = createdMatch[2] ?? "";
      const obj = created.get(id);
      if (!obj) return json({ error: "not found" }, 404);
      if (rest === "/srs") return json([]);
      if (rest.startsWith("/items")) {
        const body = route.request().postDataJSON() as { items?: unknown[]; ids?: string[] };
        patches.push({ method, body });
        const now = new Date();
        const res =
          rest === "/items/remove"
            ? removeItems(obj, body.ids ?? [], now)
            : method === "PATCH"
              ? updateItems(obj, body.items ?? [], now)
              : addItems(obj, body.items ?? [], now);
        created.set(id, res.object);
        return json({ ok: true, id, count: res.ids.length, ids: res.ids });
      }
      if (method === "PATCH") {
        const next = { ...obj, ...(route.request().postDataJSON() as object) } as LearningObject;
        created.set(id, next);
        return json(next);
      }
      return json(obj);
    }
    if (path === "/workspaces/ws1/objects/deck1") return json(deck);
    if (path === "/workspaces/ws1/objects/deck1/srs") return json([]);
    if (path === "/workspaces/ws1/due") {
      const items = deck.cards.map((c) => ({
        objectId: "deck1",
        itemId: c.id,
        direction: "fwd",
        isNew: true,
        due: "2026-11-27T09:00:00Z",
      }));
      return json({ items, dueCount: 0, newCount: items.length });
    }
    if (path === "/workspaces/ws1/reviews" && method === "POST") {
      reviews.push(route.request().postDataJSON() as MockApi["reviews"][number]);
      return json({ state: {}, preview: {} });
    }
    if (path.startsWith("/workspaces/ws1/objects/deck1/items")) {
      const body = route.request().postDataJSON() as { items?: unknown[]; ids?: string[] };
      patches.push({ method, body });
      const now = new Date();
      const obj = deck as unknown as LearningObject;
      const res =
        method === "PATCH"
          ? updateItems(obj, body.items ?? [], now)
          : removeItems(obj, body.ids ?? [], now);
      deck = res.object as unknown as typeof deck;
      objects[0] = deck;
      return json({ ok: true, id: "deck1", count: res.ids.length, ids: res.ids });
    }
    if (path === "/workspaces/ws1/sessions" && method === "GET")
      return json(session ? [sessionDto()] : []);
    if (path === "/workspaces/ws1/sessions" && method === "POST") {
      session = { id: "s1", title: "" };
      return json(sessionDto(), 201);
    }
    if (path === "/workspaces/ws1/sessions/s1/messages") {
      const body = route.request().postDataJSON() as MockApi["sent"][number];
      sent.push(body);
      if (session) session.title = body.text;
      entries.push({
        kind: "user",
        id: `u${entries.length}`,
        at: "2026-11-27T09:00:00Z",
        text: body.text,
        ...(body.action ? { action: body.action.name } : {}),
        ...(body.sources?.length
          ? { sources: body.sources.map((id) => ({ id, title: "Cell Biology", kind: "pdf" })) }
          : {}),
      });
      return json({ turnId: "t1" }, 202);
    }
    if (path === "/workspaces/ws1/sessions/s1") return json({ session: sessionDto(), entries });
    if (path === "/due") {
      const items = deck.cards.map((c) => ({
        workspaceId: "ws1",
        objectId: "deck1",
        itemId: c.id,
        direction: "fwd",
        isNew: true,
        due: "2026-11-27T09:00:00Z",
      }));
      return json({ items, dueCount: 0, newCount: items.length });
    }
    if (path === "/workspaces/ws1/ingest/upload" && method === "POST") {
      const name = url.searchParams.get("name") ?? "";
      const n = uploads.push({
        name,
        bytes: route.request().postDataBuffer()?.length ?? 0,
        contentType: route.request().headers()["content-type"] ?? "",
      });
      return json(ingestJob(`job${n}`, name, name.endsWith(".apkg") ? "anki" : "pdf"), 202);
    }
    if (path === "/workspaces/ws1/ingest/url" && method === "POST") {
      const body = route.request().postDataJSON() as { url: string };
      const n = uploads.push({ name: body.url, bytes: 0, contentType: "url" });
      return json(ingestJob(`job${n}`, body.url, "web"), 202);
    }
    if (/^\/workspaces\/ws1\/ingest\/job\d+\/cancel$/.test(path)) {
      cancelled.push(path.split("/")[4] ?? "");
      return json(ingestJob(path.split("/")[4] ?? "", "x", "pdf"));
    }
    if (path === "/stats/overview")
      return json({
        ...overview(reviews.length, deck.cards.length),
        plans: plan ? [plan] : [],
        exams: examResults,
        ...(opts.pluginAttempts ? { pluginAttempts: opts.pluginAttempts } : {}),
      });
    if (path === "/workspaces/ws1/confusions" && method === "GET") return json(confusionPairs);
    if (path === "/workspaces/ws1/confusions" && method === "POST") {
      const body = route.request().postDataJSON() as { given: string };
      confusionReports.push(body.given);
      return json({ match: null, count: 0, suggest: false });
    }
    if (path === "/workspaces/ws1/confusions/dismiss") {
      confusionPairs.length = 0;
      return json({ ok: true });
    }
    if (path === "/workspaces/ws1/feynman" && method === "POST") {
      feynmanCalls.push(route.request().postDataJSON() as { topic: string; explanation: string });
      return json({
        covered: ["Chlorophyll absorbs light"],
        gaps: ["Why leaves look green"],
        misconceptions: [
          { claim: "It absorbs green light", correction: "It reflects green light." },
        ],
        feedback: "Nice, you've got the core idea!",
        sources: ["Lecture 2"],
      });
    }
    if (path === "/workspaces/ws1/plan" && method === "GET") return json({ summary: plan });
    if (path === "/workspaces/ws1/plan" && method === "PUT") {
      const body = route.request().postDataJSON() as { examDate: string; objectIds: string[] };
      plan = {
        workspaceId: "ws1",
        workspaceName: "Biology",
        plan: { ...body, createdAt: "2026-11-28T09:00:00Z", updatedAt: "2026-11-28T09:00:00Z" },
        daysLeft: 12,
        desiredRetention: 0.92,
        newPerDay: 70,
        newToday: 70,
        dailyTarget: 82,
        estMinutes: 30,
        realistic: false,
        warnings: ["too-many-new"],
        newRemaining: 700,
        dueToday: 12,
      };
      return json(plan);
    }
    if (path === "/workspaces/ws1/exams" && method === "POST") return json(EXAM, 201);
    if (path === "/workspaces/ws1/exams/results" && method === "POST") {
      const body = route.request().postDataJSON() as {
        answers: { correct: boolean; score: number }[];
      };
      const score = body.answers.reduce((n, a) => n + a.score, 0);
      const percent = Math.round((score / body.answers.length) * 1000) / 10;
      const result = {
        id: "exam1",
        workspaceId: "ws1",
        workspaceName: "Biology",
        takenAt: "2026-11-28T10:00:00Z",
        durationMin: 10,
        usedSec: 120,
        score,
        maxScore: body.answers.length,
        percent,
        scale: "de",
        grade: percent >= 81 ? "2" : percent >= 50 ? "4" : "6",
        weakTopics: body.answers.every((a) => a.correct)
          ? []
          : [{ topic: "Photosynthesis", objectId: "deck1", missed: 1, total: 3, itemIds: ["c1"] }],
      };
      examResults.unshift(result);
      return json(result, 201);
    }
    if (path === "/workspaces/ws1/tutor" && method === "POST") {
      tutorCalls.push(route.request().postDataJSON() as MockApi["tutorCalls"][number]);
      const lines = [
        { type: "text", delta: "Chlorophyll absorbs red and blue light. " },
        { type: "text", delta: "Why do leaves look green?" },
        { type: "done" },
      ];
      return route.fulfill({
        status: 200,
        contentType: "application/x-ndjson",
        body: lines.map((l) => JSON.stringify(l)).join("\n") + "\n",
      });
    }
    return json({ error: `unmocked ${method} ${path}` }, 404);
  });

  return {
    socket,
    sent,
    confusionReports,
    feynmanCalls,
    uploads,
    created,
    cancelled,
    reviews,
    patches,
    tutorCalls,
    writeHeaders,
    addDeck: () => void (objects.includes(deck) || objects.push(deck)),
  };
}

/** Plays a streamed turn that creates the Photosynthesis deck. */
export function streamDeckTurn(socket: () => WebSocketRoute): void {
  const ws = socket();
  const base = { workspaceId: "ws1", sessionId: "s1", turnId: "t1" };
  const events = [
    { kind: "chat.turn", ...base, status: "running" },
    { kind: "chat.event", ...base, event: { type: "text", delta: "Making your " } },
    { kind: "chat.event", ...base, event: { type: "text", delta: "cards." } },
    {
      kind: "chat.event",
      ...base,
      event: { type: "tool_call", id: "tc1", name: "create_deck", input: {} },
    },
    { kind: "object.created", workspaceId: "ws1", objectId: "deck1", origin: "api" },
    {
      kind: "chat.event",
      ...base,
      event: {
        type: "tool_result",
        id: "tc1",
        ok: true,
        summary: '{"ok":true,"id":"deck1"}',
        objectId: "deck1",
      },
    },
  ];
  for (const e of events) ws.send(JSON.stringify(e));
}
