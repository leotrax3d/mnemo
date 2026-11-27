import os from "node:os";
import path from "node:path";

export interface ServerConfig {
  host: string;
  /** MNEMO_HOST was set: it wins over the Remote access setting. */
  hostFromEnv: boolean;
  /** MNEMO_REMOTE=1: require logins even on loopback (Mnemo behind a local reverse proxy). */
  forceRemote: boolean;
  port: number;
  /** Folder holding mnemo.db and workspaces/. */
  dataRoot: string;
  /** Built web app to serve (MNEMO_WEB_DIR); unset in development (Vite serves it). */
  webDir?: string;
}

export const DEFAULT_PORT = 4321;
export const LOOPBACK_HOST = "127.0.0.1";

export function defaultDataRoot(): string {
  return path.join(os.homedir(), "Mnemo");
}

/** Reads server config from env. Binds to loopback unless explicitly overridden. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const envHost = env.MNEMO_HOST?.trim();
  const rawPort = env.MNEMO_PORT?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`MNEMO_PORT must be an integer 1-65535, got "${rawPort ?? ""}"`);
  }
  const rawRoot = env.MNEMO_DATA_DIR?.trim();
  const dataRoot = path.resolve(rawRoot || defaultDataRoot());
  const webDir = env.MNEMO_WEB_DIR?.trim();
  return {
    host: envHost || LOOPBACK_HOST,
    hostFromEnv: Boolean(envHost),
    forceRemote: env.MNEMO_REMOTE === "1",
    port,
    dataRoot,
    ...(webDir ? { webDir: path.resolve(webDir) } : {}),
  };
}

/**
 * Where to listen: MNEMO_HOST if set, else the Remote access setting (0.0.0.0 when on), else
 * loopback. Any non-loopback address turns on the login guard.
 */
export function resolveListen(
  config: ServerConfig,
  remote: { enabled: boolean; host: string },
): { host: string; remote: boolean } {
  const host = config.hostFromEnv ? config.host : remote.enabled ? remote.host : LOOPBACK_HOST;
  // MNEMO_REMOTE=1: logins required although Mnemo listens on loopback (behind a reverse proxy).
  return { host, remote: config.forceRemote || !isLoopbackHost(host) };
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK.has(host.toLowerCase());
}
