import os from "node:os";
import path from "node:path";

export interface ServerConfig {
  host: string;
  port: number;
  /** Folder holding mnemo.db and workspaces/. */
  dataRoot: string;
}

export const DEFAULT_PORT = 4321;

export function defaultDataRoot(): string {
  return path.join(os.homedir(), "Mnemo");
}

/** Reads server config from env. Binds to loopback unless explicitly overridden. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const host = env.MNEMO_HOST?.trim() || "127.0.0.1";
  const rawPort = env.MNEMO_PORT?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`MNEMO_PORT must be an integer 1-65535, got "${rawPort ?? ""}"`);
  }
  const rawRoot = env.MNEMO_DATA_DIR?.trim();
  const dataRoot = path.resolve(rawRoot || defaultDataRoot());
  return { host, port, dataRoot };
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK.has(host.toLowerCase());
}
