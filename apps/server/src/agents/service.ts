/**
 * Agent sessions: one chat per session, transcripts in `workspaces/<slug>/chats/<id>.jsonl`,
 * the index in SQLite, live provider sessions in memory. Each turn streams its events over the
 * event bus (`chat.*` on `/api/events`); the finished turn is appended to the transcript.
 */
import {
  ConflictError,
  NotFoundError,
  ValidationError,
  newId,
  appendPart,
  objectIdFromSummary,
  type AssistantPart,
  type ChatStreamEvent,
  type CreateSessionBody,
  type ProviderId,
  type ProvidersDto,
  type ProviderStatus,
  type SendMessageBody,
  type SessionDetail,
  type SessionDto,
  type ToolCallDto,
  type TranscriptEntry,
  type UpdateProviderSettingsBody,
} from "@mnemo/core";
import { renderPrompt } from "@mnemo/mcp";
import {
  DEFAULT_OLLAMA_HOST,
  DEFAULT_OPENAI_BASE_URL,
  PROVIDER_CATALOG,
  buildMcpConfig,
  createAnthropicProvider,
  createClaudeCodeProvider,
  createCodexProvider,
  createMnemoToolHost,
  createOllamaProvider,
  createOpenAiProvider,
  loadSystemPrompt,
  type AgentEvent,
  type AgentProvider,
  type AgentSession,
  type DetectResult,
  type HistoryTurn,
  type ToolHost,
} from "@mnemo/providers";
import fs from "node:fs";
import path from "node:path";
import { readApiInfo } from "../api-token.js";
import type { EventBus } from "../events.js";
import { safeJoin } from "../storage/fs-utils.js";
import type { SessionIndex, SessionRecord } from "../storage/sessions.js";
import type { Store } from "../storage/store.js";
import { SettingsStore } from "./settings.js";

const DETECT_TTL_MS = 60_000;
/** Live CLI processes are closed after this much idle time; the next message resumes. */
const IDLE_CLOSE_MS = 10 * 60_000;
const TITLE_MAX = 60;

export interface AgentServiceOptions {
  dataRoot: string;
  store: Store;
  sessions: SessionIndex;
  bus: EventBus;
  now: () => Date;
  /** Replace the real providers (tests). Gets the same settings + tool host the real ones use. */
  providers?: ProvidersFactory;
}

export type ProvidersFactory = (deps: {
  settings: SettingsStore;
  tools: (workspaceDir: string) => ToolHost;
}) => AgentProvider[];

interface Live {
  /** Null while the provider session is starting. */
  session: AgentSession | null;
  idleTimer: NodeJS.Timeout | null;
  turn: { id: string; interrupted: boolean } | null;
}

function titleFrom(text: string): string {
  const t = text.replace(/\s+/g, " ").trim();
  return t.length > TITLE_MAX ? `${t.slice(0, TITLE_MAX - 1)}…` : t;
}

export class AgentService {
  readonly settings: SettingsStore;
  readonly #o: AgentServiceOptions;
  readonly #providers = new Map<ProviderId, AgentProvider>();
  readonly #detect = new Map<ProviderId, { at: number; result: DetectResult }>();
  readonly #live = new Map<string, Live>();

  constructor(o: AgentServiceOptions) {
    this.#o = o;
    this.settings = new SettingsStore(o.dataRoot);
    const list = o.providers
      ? o.providers({ settings: this.settings, tools: (dir) => this.#toolHost(dir) })
      : this.#defaultProviders();
    for (const p of list) this.#providers.set(p.id, p);
  }

  #defaultProviders(): AgentProvider[] {
    const s = this.settings;
    const tools = (dir: string) => this.#toolHost(dir);
    return [
      createClaudeCodeProvider(),
      createCodexProvider(),
      createOllamaProvider({
        host: () => s.provider("ollama").host ?? DEFAULT_OLLAMA_HOST,
        defaultModel: () => s.provider("ollama").model,
        tools,
      }),
      createAnthropicProvider({
        apiKey: () => s.provider("anthropic-api").apiKey,
        defaultModel: () => s.provider("anthropic-api").model,
        tools,
      }),
      createOpenAiProvider({
        apiKey: () => s.provider("openai-api").apiKey,
        defaultModel: () => s.provider("openai-api").model,
        baseUrl: () => s.provider("openai-api").baseUrl,
        tools,
      }),
    ];
  }

  /** In-process mnemo tools for the internal loop, bound to the workspace in `dir`. */
  #toolHost(dir: string): ToolHost {
    const { store, dataRoot } = this.#o;
    const ws = store
      .listWorkspaces()
      .find((w) => path.resolve(store.workspaceDir(w.id)) === path.resolve(dir));
    const api = readApiInfo(dataRoot);
    if (!ws || !api) throw new Error("Mnemo's API isn't ready yet; try again in a moment.");
    return createMnemoToolHost({ dataRoot, url: api.url, token: api.token, workspaceId: ws.id });
  }

  /* ---------------------------------------------------------- providers */

  async listProviders(refresh = false): Promise<ProvidersDto> {
    const settings = this.settings.get();
    const providers = await Promise.all(
      PROVIDER_CATALOG.filter((m) => this.#providers.has(m.id)).map(async (meta) => {
        const p = this.#providers.get(meta.id) as AgentProvider;
        let cached = this.#detect.get(meta.id);
        if (refresh || !cached || Date.now() - cached.at > DETECT_TTL_MS) {
          let result: DetectResult;
          try {
            result = await p.detect();
          } catch (err) {
            result = { available: false, note: (err as Error).message.split("\n")[0] ?? "" };
          }
          cached = { at: Date.now(), result };
          this.#detect.set(meta.id, cached);
        }
        const conf = settings.providers[meta.id] ?? {};
        const r = cached.result;
        const model = conf.model ?? meta.defaultModel;
        const status: ProviderStatus = {
          id: meta.id,
          label: meta.label,
          kind: meta.kind,
          available: r.available,
          ...(r.version ? { version: r.version } : {}),
          ...(r.note ? { note: r.note } : {}),
          models: [...new Set([...(r.models ?? []), ...meta.models])],
          ...(model ? { model } : {}),
          setup: meta.setup,
          capabilities: p.capabilities,
          checkedAt: new Date(cached.at).toISOString(),
          ...(meta.kind === "api-key" ? { hasKey: Boolean(conf.apiKey) } : {}),
          ...(meta.id === "ollama" ? { host: conf.host ?? DEFAULT_OLLAMA_HOST } : {}),
          ...(meta.id === "openai-api" ? { baseUrl: conf.baseUrl ?? DEFAULT_OPENAI_BASE_URL } : {}),
        };
        return status;
      }),
    );
    return { defaultProvider: settings.defaultProvider, providers };
  }

  async updateSettings(body: UpdateProviderSettingsBody): Promise<ProvidersDto> {
    this.settings.update(body);
    // Keys/hosts changed: detection must run again for those providers.
    for (const id of Object.keys(body.providers ?? {})) this.#detect.delete(id as ProviderId);
    return this.listProviders();
  }

  /* ---------------------------------------------------------- sessions */

  #record(wsId: string, sid: string): SessionRecord {
    const rec = this.#o.sessions.get(sid);
    if (!rec || rec.workspaceId !== wsId) throw new NotFoundError(`session ${sid} not found`);
    return rec;
  }

  #dto(rec: SessionRecord): SessionDto {
    return {
      id: rec.id,
      workspaceId: rec.workspaceId,
      provider: rec.provider as ProviderId,
      model: rec.model,
      title: rec.title,
      createdAt: rec.createdAt,
      updatedAt: rec.updatedAt,
      running: Boolean(this.#live.get(rec.id)?.turn),
    };
  }

  #chatFile(wsId: string, sid: string): string {
    return safeJoin(this.#o.store.workspaceDir(wsId), "chats", `${sid}.jsonl`);
  }

  #runtimeDir(sid: string): string {
    return safeJoin(this.#o.dataRoot, ".runtime", "sessions", sid);
  }

  #emitSession(wsId: string, sid: string, change: "created" | "updated" | "deleted"): void {
    this.#o.bus.emit({ kind: "chat.session", workspaceId: wsId, sessionId: sid, change });
  }

  listSessions(wsId: string): SessionDto[] {
    this.#o.store.getWorkspace(wsId);
    return this.#o.sessions.list(wsId).map((r) => this.#dto(r));
  }

  createSession(wsId: string, body: CreateSessionBody): SessionDto {
    this.#o.store.getWorkspace(wsId);
    if (!this.#providers.has(body.provider)) {
      throw new ValidationError(`provider: "${body.provider}" is not enabled`);
    }
    const at = this.#o.now().toISOString();
    const rec: SessionRecord = {
      id: newId(),
      workspaceId: wsId,
      provider: body.provider,
      model: body.model ?? null,
      title: "",
      resumeId: null,
      createdAt: at,
      updatedAt: at,
    };
    this.#o.sessions.upsert(rec);
    this.#emitSession(wsId, rec.id, "created");
    return this.#dto(rec);
  }

  readTranscript(wsId: string, sid: string): TranscriptEntry[] {
    let raw: string;
    try {
      raw = fs.readFileSync(this.#chatFile(wsId, sid), "utf8");
    } catch {
      return [];
    }
    const out: TranscriptEntry[] = [];
    for (const line of raw.split("\n")) {
      if (!line.trim()) continue;
      try {
        out.push(JSON.parse(line) as TranscriptEntry);
      } catch {
        // a torn last line (crash mid-write) is skipped
      }
    }
    return out;
  }

  getSession(wsId: string, sid: string): SessionDetail {
    return { session: this.#dto(this.#record(wsId, sid)), entries: this.readTranscript(wsId, sid) };
  }

  async updateSession(
    wsId: string,
    sid: string,
    body: { title?: string | undefined; model?: string | null | undefined },
  ): Promise<SessionDto> {
    const rec = this.#record(wsId, sid);
    const next: SessionRecord = { ...rec, updatedAt: this.#o.now().toISOString() };
    if (body.title !== undefined) next.title = body.title;
    if (body.model !== undefined && body.model !== rec.model) {
      if (this.#live.get(sid)?.turn) throw new ConflictError("session is busy; stop it first");
      next.model = body.model;
      // The next message starts a fresh process with the new model (and resumes the chat).
      await this.#closeLive(sid);
    }
    this.#o.sessions.upsert(next);
    this.#emitSession(wsId, sid, "updated");
    return this.#dto(next);
  }

  async deleteSession(wsId: string, sid: string): Promise<void> {
    this.#record(wsId, sid);
    await this.#closeLive(sid);
    fs.rmSync(this.#chatFile(wsId, sid), { force: true });
    fs.rmSync(this.#runtimeDir(sid), { recursive: true, force: true });
    this.#o.sessions.remove(sid);
    this.#emitSession(wsId, sid, "deleted");
  }

  /* ---------------------------------------------------------- turns */

  #append(wsId: string, sid: string, entry: TranscriptEntry): void {
    const file = this.#chatFile(wsId, sid);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(entry)}\n`);
  }

  /** Starts the provider session (writes mcp.json + prompt into `.runtime/sessions/<id>`). */
  async #startSession(rec: SessionRecord): Promise<AgentSession> {
    const provider = this.#providers.get(rec.provider as ProviderId);
    if (!provider) throw new Error(`Provider ${rec.provider} is not available.`);
    const dir = this.#runtimeDir(rec.id);
    fs.mkdirSync(dir, { recursive: true });
    const mcpConfigPath = path.join(dir, "mcp.json");
    fs.writeFileSync(
      mcpConfigPath,
      JSON.stringify(
        buildMcpConfig({ dataRoot: this.#o.dataRoot, workspaceId: rec.workspaceId }),
        null,
        2,
      ),
    );
    const history: HistoryTurn[] = provider.capabilities.resume
      ? []
      : this.readTranscript(rec.workspaceId, rec.id).map((e) => ({
          role: e.kind,
          text: e.text,
        }));
    const model = rec.model ?? this.settings.provider(provider.id).model;
    const session = await provider.startSession({
      sessionId: rec.id,
      workspaceDir: this.#o.store.workspaceDir(rec.workspaceId),
      mcpConfigPath,
      systemPrompt: loadSystemPrompt(),
      ...(model ? { model } : {}),
      ...(rec.resumeId ? { resumeId: rec.resumeId } : {}),
      history,
    });
    return session;
  }

  #promptText(body: SendMessageBody): string {
    if (!body.action) return body.text;
    const msg = renderPrompt(body.action.name, body.action.args ?? {}).messages[0]?.content;
    const task = msg && msg.type === "text" ? msg.text : "";
    return body.text.trim()
      ? `${task}\n\nTopic and details from the user: ${body.text.trim()}`
      : task;
  }

  /** Starts a turn and returns at once; progress arrives as `chat.*` events. */
  async send(wsId: string, sid: string, body: SendMessageBody): Promise<{ turnId: string }> {
    const rec = this.#record(wsId, sid);
    if (!body.text.trim() && !body.action) throw new ValidationError("text: must not be empty");
    if (this.#live.get(sid)?.turn)
      throw new ConflictError("a reply is still running in this session");
    const turnId = newId();
    const now = () => this.#o.now().toISOString();
    const userEntry: TranscriptEntry = {
      kind: "user",
      id: newId(),
      at: now(),
      text: body.text,
      ...(body.attachments?.length ? { attachments: body.attachments } : {}),
      ...(body.action ? { action: body.action.name } : {}),
    };
    this.#append(wsId, sid, userEntry);
    if (!rec.title) {
      rec.title = titleFrom(body.text) || body.action?.name.replace(/-/g, " ") || "Chat";
    }
    rec.updatedAt = now();
    this.#o.sessions.upsert(rec);
    this.#emitSession(wsId, sid, "updated");

    const emit = (event: ChatStreamEvent) =>
      this.#o.bus.emit({ kind: "chat.event", workspaceId: wsId, sessionId: sid, turnId, event });
    const turn = { id: turnId, interrupted: false };
    // Placeholder so a second send is rejected while the session starts.
    const pending: Live = { session: null, idleTimer: null, turn };
    const existing = this.#live.get(sid);
    if (existing) {
      if (existing.idleTimer) clearTimeout(existing.idleTimer);
      existing.idleTimer = null;
      existing.turn = turn;
    } else this.#live.set(sid, pending);
    this.#o.bus.emit({
      kind: "chat.turn",
      workspaceId: wsId,
      sessionId: sid,
      turnId,
      status: "running",
    });

    void this.#runTurn(rec, body, turn, emit);
    return { turnId };
  }

  async #runTurn(
    rec: SessionRecord,
    body: SendMessageBody,
    turn: { id: string; interrupted: boolean },
    emit: (e: ChatStreamEvent) => void,
  ): Promise<void> {
    const wsId = rec.workspaceId;
    const sid = rec.id;
    let text = "";
    const parts: AssistantPart[] = [];
    const tools = new Map<string, ToolCallDto>();
    const errors: string[] = [];
    let usage: { input: number; output: number } | undefined;
    let live: Live | null = null;
    try {
      live = this.#live.get(sid) ?? null;
      if (!live?.session) {
        // The placeholder from send() stays in the map while starting, so interrupt() sees it.
        const session = await this.#startSession(rec);
        const cur = this.#live.get(sid);
        if (!cur || cur.turn !== turn) {
          // Deleted or replaced while starting.
          await session.close();
          throw new Error("interrupted");
        }
        cur.session = session;
        live = cur;
      }
      if (turn.interrupted) throw new Error("interrupted");
      if (!live.session) throw new Error("interrupted");
      for await (const ev of live.session.send({
        text: this.#promptText(body),
        attachments: body.attachments,
        action: body.action?.name,
      })) {
        switch (ev.type) {
          case "text":
            text += ev.delta;
            appendPart(parts, ev);
            emit(ev);
            break;
          case "tool_call":
            tools.set(ev.id, { id: ev.id, name: ev.name, input: ev.input });
            appendPart(parts, { type: "tool", id: ev.id });
            emit(ev);
            break;
          case "tool_result": {
            const objectId = ev.ok ? objectIdFromSummary(ev.summary) : undefined;
            const call = tools.get(ev.id);
            if (call)
              Object.assign(call, {
                ok: ev.ok,
                summary: ev.summary,
                ...(objectId ? { objectId } : {}),
              });
            emit({ ...ev, ...(objectId ? { objectId } : {}) });
            break;
          }
          case "error":
            errors.push(ev.message);
            emit(ev);
            break;
          case "done":
            if (ev.usage) usage = ev.usage;
            break;
        }
      }
    } catch (err) {
      if (!turn.interrupted) {
        const message = (err as Error).message.split("\n")[0] ?? "error";
        errors.push(message);
        emit({ type: "error", message });
      }
    }
    const entry: TranscriptEntry = {
      kind: "assistant",
      id: newId(),
      at: this.#o.now().toISOString(),
      text,
      tools: [...tools.values()],
      ...(parts.length ? { parts } : {}),
      ...(errors.length ? { error: errors.join(" · ") } : {}),
      ...(turn.interrupted ? { interrupted: true } : {}),
      ...(usage ? { usage } : {}),
    };
    try {
      this.#append(wsId, sid, entry);
      const fresh = this.#o.sessions.get(sid);
      if (fresh) {
        this.#o.sessions.upsert({
          ...fresh,
          resumeId: live?.session?.resumeId ?? fresh.resumeId,
          updatedAt: entry.at,
        });
      }
    } catch {
      // Session or workspace deleted mid-turn.
    }
    const cur = this.#live.get(sid);
    if (cur && cur.turn === turn) {
      cur.turn = null;
      if (cur.session) {
        cur.idleTimer = setTimeout(() => void this.#closeLive(sid), IDLE_CLOSE_MS);
        cur.idleTimer.unref();
      } else this.#live.delete(sid);
    }
    this.#o.bus.emit({
      kind: "chat.turn",
      workspaceId: wsId,
      sessionId: sid,
      turnId: turn.id,
      status: "idle",
    });
  }

  /* ---------------------------------------------------------- one-shot */

  /**
   * One text answer without tools, MCP or history (tutor). Runs in a scratch dir under
   * `.runtime/oneshot/`, which is removed afterwards; `signal` interrupts the provider.
   */
  async *oneShot(opts: {
    provider?: ProviderId | undefined;
    model?: string | undefined;
    systemPrompt: string;
    text: string;
    signal?: AbortSignal | undefined;
  }): AsyncIterable<AgentEvent> {
    const id = opts.provider ?? this.settings.get().defaultProvider;
    const provider = this.#providers.get(id);
    if (!provider) throw new ValidationError(`provider: "${id}" is not enabled`);
    const sid = newId();
    const dir = safeJoin(this.#o.dataRoot, ".runtime", "oneshot", sid);
    fs.mkdirSync(dir, { recursive: true });
    const model = opts.model ?? this.settings.provider(id).model;
    let session: AgentSession | null = null;
    const stop = () => void session?.interrupt();
    opts.signal?.addEventListener("abort", stop, { once: true });
    try {
      session = await provider.startSession({
        sessionId: sid,
        workspaceDir: dir,
        mcpConfigPath: path.join(dir, "mcp.json"),
        systemPrompt: opts.systemPrompt,
        ...(model ? { model } : {}),
        noTools: true,
      });
      if (opts.signal?.aborted) return;
      for await (const ev of session.send({ text: opts.text })) {
        if (opts.signal?.aborted) break;
        yield ev;
        if (ev.type === "done") break;
      }
    } finally {
      opts.signal?.removeEventListener("abort", stop);
      await session?.close().catch(() => undefined);
      fs.rmSync(dir, { recursive: true, force: true, maxRetries: 3 });
    }
  }

  async interrupt(wsId: string, sid: string): Promise<void> {
    this.#record(wsId, sid);
    const live = this.#live.get(sid);
    if (!live?.turn) return;
    live.turn.interrupted = true;
    await live.session?.interrupt();
  }

  async #closeLive(sid: string): Promise<void> {
    const live = this.#live.get(sid);
    if (!live) return;
    this.#live.delete(sid);
    if (live.idleTimer) clearTimeout(live.idleTimer);
    if (live.turn) live.turn.interrupted = true;
    await live.session?.close().catch(() => undefined);
  }

  async close(): Promise<void> {
    await Promise.all([...this.#live.keys()].map((sid) => this.#closeLive(sid)));
  }
}
