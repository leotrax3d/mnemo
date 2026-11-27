import type { Page, WebSocketRoute } from "@playwright/test";

/** A tiny in-memory Mnemo API for UI tests (no server, no agent). */
export interface MockApi {
  /** Resolves once the app's event socket is connected; returns the newest one (StrictMode opens two). */
  socket: Promise<() => WebSocketRoute>;
  sent: { text: string; action?: { name: string } }[];
  /** Makes the Photosynthesis deck exist (as if an agent created it). */
  addDeck(): void;
}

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

export async function mockApi(page: Page, opts: { withDeck?: boolean } = {}): Promise<MockApi> {
  const sent: MockApi["sent"] = [];
  const objects: (typeof DECK)[] = opts.withDeck ? [DECK] : [];
  let session: { id: string; title: string } | null = null;
  const entries: unknown[] = [];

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
    if (path === "/workspaces/ws1/objects") {
      return json(
        objects.map((o) => ({
          id: o.id,
          type: o.type,
          title: o.title,
          tags: [],
          itemCount: o.cards.length,
          updatedAt: o.updatedAt,
          quality: 100,
        })),
      );
    }
    if (path === "/workspaces/ws1/objects/deck1") return json(DECK);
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
      });
      return json({ turnId: "t1" }, 202);
    }
    if (path === "/workspaces/ws1/sessions/s1") return json({ session: sessionDto(), entries });
    return json({ error: `unmocked ${method} ${path}` }, 404);
  });

  return { socket, sent, addDeck: () => void (objects.includes(DECK) || objects.push(DECK)) };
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
