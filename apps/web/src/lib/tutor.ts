import type { Direction, ProviderId, TutorStreamLine } from "@mnemo/core";
import { ApiError, authHeaders } from "@/lib/api";

/** Splits a byte stream into JSON lines; a partial last line waits for the next chunk. */
export async function readNdjson<T>(
  body: ReadableStream<Uint8Array>,
  onLine: (line: T) => void,
): Promise<void> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = "";
  const flush = (all: boolean) => {
    const parts = buf.split("\n");
    buf = all ? "" : (parts.pop() ?? "");
    for (const p of parts) {
      if (!p.trim()) continue;
      try {
        onLine(JSON.parse(p) as T);
      } catch {
        // skip a malformed line
      }
    }
  };
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    flush(false);
  }
  buf += decoder.decode();
  flush(true);
}

export interface TutorRequest {
  objectId: string;
  itemId: string;
  direction: Direction;
  /** What the learner answered, or nothing when they pressed "Again". */
  answer?: string | undefined;
  provider?: ProviderId | undefined;
  model?: string | null | undefined;
}

/**
 * Asks the server's tutor (POST /workspaces/:ws/tutor) and streams the text into `onDelta`.
 * Resolves when the answer is complete; rejects with the server's one-line error.
 */
export async function streamTutor(
  wsId: string,
  req: TutorRequest,
  opts: { signal: AbortSignal; onDelta: (delta: string) => void },
): Promise<void> {
  const body = {
    objectId: req.objectId,
    itemId: req.itemId,
    direction: req.direction,
    ...(req.answer ? { answer: req.answer.slice(0, 500) } : {}),
    ...(req.provider ? { provider: req.provider } : {}),
    ...(req.model ? { model: req.model } : {}),
  };
  let res: Response;
  try {
    res = await fetch(`/api/workspaces/${wsId}/tutor`, {
      method: "POST",
      headers: { ...authHeaders("POST"), "content-type": "application/json" },
      body: JSON.stringify(body),
      signal: opts.signal,
    });
  } catch (e) {
    if (opts.signal.aborted) throw e;
    throw new ApiError(0, "Mnemo server is not reachable");
  }
  if (!res.ok || !res.body) {
    let msg = `HTTP ${res.status}`;
    try {
      const data = (await res.json()) as { error?: unknown };
      if (typeof data.error === "string") msg = data.error;
    } catch {
      // keep the status text
    }
    throw new ApiError(res.status, msg);
  }
  let error: string | null = null;
  let done = false;
  await readNdjson<TutorStreamLine>(res.body, (line) => {
    if (line.type === "text") opts.onDelta(line.delta);
    else if (line.type === "error") error = line.message;
    else done = true;
  });
  if (error) throw new ApiError(502, error);
  if (!done && !opts.signal.aborted) throw new ApiError(502, "The tutor stopped early");
}
