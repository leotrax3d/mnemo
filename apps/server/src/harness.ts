/**
 * Starts a real Mnemo server in-process on a free loopback port. Used by the MCP tests and the
 * eval runner, which need the full REST stack (and `api.json`) without spawning a process.
 */
import crypto from "node:crypto";
import type { AddressInfo } from "node:net";
import { writeApiInfo } from "./api-token.js";
import { buildApp } from "./app.js";
import { createContext, type AppContext, type ContextOptions } from "./context.js";

export interface RunningServer {
  url: string;
  token: string;
  ctx: AppContext;
  close(): Promise<void>;
}

export async function startServer(
  opts: ContextOptions & { writeApiFile?: boolean },
): Promise<RunningServer> {
  const ctx = await createContext({ watch: false, ...opts });
  const token = crypto.randomBytes(32).toString("base64url");
  const app = buildApp({ ctx, apiToken: token });
  await app.listen({ host: "127.0.0.1", port: 0 });
  const { port } = app.server.address() as AddressInfo;
  const url = `http://127.0.0.1:${port}`;
  if (opts.writeApiFile ?? true) writeApiInfo(ctx.dataRoot, { url, token, pid: process.pid });
  return {
    url,
    token,
    ctx,
    async close() {
      await app.close();
      await ctx.close();
    },
  };
}
