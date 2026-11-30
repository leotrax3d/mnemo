import type { Tool } from "@modelcontextprotocol/sdk/types.js";
import type {
  ItemsResult,
  LearningObject,
  ObjectSummary,
  ObjectType,
  MindmapNodeEdit,
  PendingItemRemoval,
  SearchHit,
  SourceChunkDto,
  SourceOverview,
  SourceSummary,
  WeakItem,
  WorkspaceDto,
} from "@mnemo/core";

/** What the MCP tools need from Mnemo, scoped to one workspace. */
export interface MnemoApi {
  workspace(): Promise<WorkspaceDto>;
  pluginTools?(): Promise<Tool[]>;
  callPluginTool?(name: string, args: unknown): Promise<unknown>;
  listObjects(type?: ObjectType): Promise<ObjectSummary[]>;
  getObject(id: string): Promise<LearningObject>;
  createObject(body: Record<string, unknown>): Promise<LearningObject>;
  replaceObject(id: string, body: Record<string, unknown>): Promise<LearningObject>;
  patchObject(id: string, body: Record<string, unknown>): Promise<LearningObject>;
  addItems(
    id: string,
    items: unknown[],
    position?: number,
  ): Promise<ItemsResult | PendingItemRemoval>;
  editMindmapNode(id: string, edit: MindmapNodeEdit): Promise<ItemsResult | PendingItemRemoval>;
  updateItems(id: string, items: unknown[]): Promise<ItemsResult | PendingItemRemoval>;
  removeItems(id: string, ids: string[]): Promise<ItemsResult | PendingItemRemoval>;
  listSources(): Promise<SourceSummary[]>;
  sourceOverview(id: string): Promise<SourceOverview>;
  sourceChunk(id: string, chunk: number): Promise<SourceChunkDto>;
  weakItems(limit: number): Promise<WeakItem[]>;
  search(q: string, limit: number): Promise<SearchHit[]>;
  /** Copies an image source into the workspace assets (for image occlusion). */
  assetFromSource(sourceId: string): Promise<{ asset: string; width?: number; height?: number }>;
}

/** A non-2xx answer from the server. `message` is the server's one-line error. */
export class ApiRequestError extends Error {
  override readonly name = "ApiRequestError";
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

export interface HttpApiOptions {
  url: string;
  token?: string | undefined;
  /** Resolves the workspace lazily (first call), so the MCP server can start before Mnemo. */
  workspaceId: () => Promise<string>;
  fetch?: typeof fetch;
}

/** Thin REST client for apps/server. Every write goes through the server, so the UI updates live. */
export class HttpApi implements MnemoApi {
  readonly #opts: HttpApiOptions;
  readonly #fetch: typeof fetch;

  constructor(opts: HttpApiOptions) {
    this.#opts = { ...opts, url: opts.url.replace(/\/+$/, "") };
    this.#fetch = opts.fetch ?? fetch;
  }

  async request<T>(method: string, path: string, body?: unknown): Promise<T> {
    const headers: Record<string, string> = { accept: "application/json" };
    if (this.#opts.token) headers.authorization = `Bearer ${this.#opts.token}`;
    if (body !== undefined) headers["content-type"] = "application/json";
    let res: Response;
    try {
      res = await this.#fetch(`${this.#opts.url}/api${path}`, {
        method,
        headers,
        ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
      });
    } catch {
      throw new ApiRequestError(
        0,
        `Mnemo is not running at ${this.#opts.url}. Ask the user to start Mnemo.`,
      );
    }
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      // fall through with raw text
    }
    if (!res.ok) {
      const msg =
        data && typeof data === "object" && "error" in data
          ? String((data as { error: unknown }).error)
          : `HTTP ${res.status}`;
      throw new ApiRequestError(res.status, msg);
    }
    return data as T;
  }

  async #ws(path = ""): Promise<string> {
    return `/workspaces/${encodeURIComponent(await this.#opts.workspaceId())}${path}`;
  }

  async #obj(id: string, path = ""): Promise<string> {
    return this.#ws(`/objects/${encodeURIComponent(id)}${path}`);
  }

  pluginTools() {
    return this.request<Tool[]>("GET", "/plugins/tools");
  }

  async callPluginTool(name: string, args: unknown) {
    return this.request<unknown>(
      "POST",
      await this.#ws(`/plugins/tools/${encodeURIComponent(name)}`),
      args,
    );
  }

  async workspace() {
    return this.request<WorkspaceDto>("GET", await this.#ws());
  }
  async listObjects(type?: ObjectType) {
    return this.request<ObjectSummary[]>(
      "GET",
      await this.#ws(`/objects${type ? `?type=${type}` : ""}`),
    );
  }
  async getObject(id: string) {
    return this.request<LearningObject>("GET", await this.#obj(id));
  }
  async createObject(body: Record<string, unknown>) {
    return this.request<LearningObject>("POST", await this.#ws("/objects"), body);
  }
  async replaceObject(id: string, body: Record<string, unknown>) {
    return this.request<LearningObject>("PUT", await this.#obj(id), body);
  }
  async patchObject(id: string, body: Record<string, unknown>) {
    return this.request<LearningObject>("PATCH", await this.#obj(id), body);
  }
  async addItems(id: string, items: unknown[], position?: number) {
    return this.request<ItemsResult | PendingItemRemoval>("POST", await this.#obj(id, "/items"), {
      items,
      ...(position !== undefined ? { position } : {}),
    });
  }
  async editMindmapNode(id: string, edit: MindmapNodeEdit) {
    return this.request<ItemsResult | PendingItemRemoval>(
      "POST",
      await this.#obj(id, "/mindmap-node"),
      edit,
    );
  }
  async updateItems(id: string, items: unknown[]) {
    return this.request<ItemsResult | PendingItemRemoval>("PATCH", await this.#obj(id, "/items"), {
      items,
    });
  }
  async removeItems(id: string, ids: string[]) {
    return this.request<ItemsResult | PendingItemRemoval>(
      "POST",
      await this.#obj(id, "/items/remove"),
      { ids },
    );
  }
  async listSources() {
    return this.request<SourceSummary[]>("GET", await this.#ws("/sources"));
  }
  async sourceOverview(id: string) {
    return this.request<SourceOverview>(
      "GET",
      await this.#ws(`/sources/${encodeURIComponent(id)}`),
    );
  }
  async sourceChunk(id: string, chunk: number) {
    return this.request<SourceChunkDto>(
      "GET",
      await this.#ws(`/sources/${encodeURIComponent(id)}?chunk=${chunk}`),
    );
  }
  async weakItems(limit: number) {
    return this.request<WeakItem[]>("GET", await this.#ws(`/weak?limit=${limit}`));
  }
  async assetFromSource(sourceId: string) {
    return this.request<{ asset: string; width?: number; height?: number }>(
      "POST",
      await this.#ws("/assets/from-source"),
      { sourceId },
    );
  }
  async search(q: string, limit: number) {
    return this.request<SearchHit[]>(
      "GET",
      await this.#ws(`/search?q=${encodeURIComponent(q)}&limit=${limit}`),
    );
  }
}
