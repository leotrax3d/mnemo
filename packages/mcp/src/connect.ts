import { parseWorkspaceFileDocument, SubjectMetadataSchema, type WorkspaceDto } from "@mnemo/core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { HttpApi } from "./api.js";

/** Same file and shape the server writes on listen (apps/server/src/api-token.ts). */
export const API_FILE = "api.json";
export const DEFAULT_URL = "http://127.0.0.1:4321";

export interface ConnectOptions {
  dataRoot?: string | undefined;
  url?: string | undefined;
  token?: string | undefined;
  /** Workspace id or slug. */
  workspace?: string | undefined;
  cwd?: string | undefined;
}

export interface ResolvedConnection {
  dataRoot: string;
  url: string;
  token: string | undefined;
  workspace: string | undefined;
}

function readJson(file: string): unknown {
  try {
    return JSON.parse(fs.readFileSync(file, "utf8"));
  } catch {
    return null;
  }
}

/** Find subject metadata in cwd or a parent, including the pre-migration workspace format. */
function workspaceFromCwd(dir: string): string | undefined {
  let cur = path.resolve(dir);
  for (let i = 0; i < 4; i++) {
    const subject = SubjectMetadataSchema.safeParse(readJson(path.join(cur, "subject.json")));
    if (subject.success) return subject.data.id;
    try {
      return parseWorkspaceFileDocument(readJson(path.join(cur, "workspace.json"))).data.id;
    } catch {
      // This directory may be a source or object folder. Continue towards its workspace.
    }
    const up = path.dirname(cur);
    if (up === cur) break;
    cur = up;
  }
  return undefined;
}

/**
 * Precedence: explicit option → env (MNEMO_DATA_DIR, MNEMO_API_URL, MNEMO_API_TOKEN,
 * MNEMO_WORKSPACE) → `<dataRoot>/api.json` → defaults. Workspace falls back to the cwd.
 */
export function resolveConnection(
  opts: ConnectOptions = {},
  env: NodeJS.ProcessEnv = process.env,
): ResolvedConnection {
  const dataRoot = path.resolve(
    opts.dataRoot ?? (env.MNEMO_DATA_DIR?.trim() || path.join(os.homedir(), "Mnemo")),
  );
  const info = readJson(path.join(dataRoot, API_FILE)) as { url?: unknown; token?: unknown } | null;
  const url =
    opts.url ??
    (env.MNEMO_API_URL?.trim() || (typeof info?.url === "string" ? info.url : DEFAULT_URL));
  const token =
    opts.token ??
    (env.MNEMO_API_TOKEN?.trim() || (typeof info?.token === "string" ? info.token : undefined));
  const workspace =
    opts.workspace ?? (env.MNEMO_WORKSPACE?.trim() || workspaceFromCwd(opts.cwd ?? process.cwd()));
  return { dataRoot, url, token, workspace };
}

/**
 * Turns an id-or-slug (or nothing) into a workspace id. With nothing given and exactly one
 * workspace on the server, that one is used.
 */
export async function pickWorkspace(api: HttpApi, wanted: string | undefined): Promise<string> {
  const list = await api.request<WorkspaceDto[]>("GET", "/workspaces");
  if (wanted) {
    const hit = list.find((w) => w.id === wanted || w.slug === wanted);
    if (!hit) throw new Error(`workspace "${wanted}" not found`);
    return hit.id;
  }
  if (list.length === 1 && list[0]) return list[0].id;
  throw new Error(
    list.length === 0
      ? "no workspace exists yet; create one in Mnemo"
      : "several workspaces exist; set MNEMO_WORKSPACE or run from a workspace folder",
  );
}

/** HttpApi bound to the resolved workspace (looked up once, on first use). */
export function connect(conn: ResolvedConnection, fetch?: typeof globalThis.fetch): HttpApi {
  let wsId: Promise<string> | null = null;
  const api: HttpApi = new HttpApi({
    url: conn.url,
    token: conn.token,
    ...(fetch ? { fetch } : {}),
    workspaceId: () => {
      wsId ??= pickWorkspace(api, conn.workspace).catch((err: unknown) => {
        wsId = null;
        throw err;
      });
      return wsId;
    },
  });
  return api;
}
