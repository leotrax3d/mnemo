import { CSRF_HEADER } from "@mnemo/core";
import { QueryClient } from "@tanstack/react-query";

/** A non-2xx answer from the Mnemo server; `message` is its one-line error. */
export class ApiError extends Error {
  override readonly name = "ApiError";
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** CSRF token of the logged-in remote session (unset on this machine, where none is needed). */
let csrfToken: string | undefined;

export function setCsrfToken(token: string | undefined): void {
  csrfToken = token;
}

/** Headers every write needs (the CSRF token with remote access). */
export function authHeaders(method: string): Record<string, string> {
  return csrfToken && method !== "GET" && method !== "HEAD" ? { [CSRF_HEADER]: csrfToken } : {};
}

/** A 401 means the remote session ended: re-check, which shows the login screen. */
export function onUnauthorized(status: number): void {
  if (status === 401) void queryClient.invalidateQueries({ queryKey: qk.auth });
}

/** Calls the local Mnemo REST API (same origin; Vite proxies /api in development). */
export async function api<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response;
  try {
    res = await fetch(`/api${path}`, {
      method,
      headers: {
        ...authHeaders(method),
        ...(body === undefined ? {} : { "content-type": "application/json" }),
      },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    });
  } catch {
    throw new ApiError(0, "Mnemo server is not reachable");
  }
  const text = await res.text();
  let data: unknown = null;
  try {
    data = text ? JSON.parse(text) : null;
  } catch {
    // non-JSON body
  }
  if (!res.ok) {
    if (!path.startsWith("/auth/")) onUnauthorized(res.status);
    const msg = (data as { error?: unknown } | null)?.error;
    throw new ApiError(res.status, typeof msg === "string" ? msg : `HTTP ${res.status}`);
  }
  return data as T;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: { staleTime: 30_000, retry: 1, refetchOnWindowFocus: false },
  },
});

/** Query keys in one place so event handlers invalidate the right things. */
export const qk = {
  auth: ["auth"] as const,
  remote: ["remote"] as const,
  workspaces: ["workspaces"] as const,
  objects: (ws: string) => ["objects", ws] as const,
  object: (ws: string, id: string) => ["object", ws, id] as const,
  objectHistory: (ws: string, id: string) => ["object-history", ws, id] as const,
  srs: (ws: string, id: string) => ["srs", ws, id] as const,
  sessions: (ws: string) => ["sessions", ws] as const,
  session: (ws: string, sid: string) => ["session", ws, sid] as const,
  providers: ["providers"] as const,
  /** Stats page (global). */
  overview: ["overview"] as const,
};
