import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { z } from "zod";

export interface ServerConfig {
  host: string;
  /** MNEMO_HOST was set; the native listener still requires loopback. */
  hostFromEnv: boolean;
  /** MNEMO_REMOTE=1: require logins even on loopback (Mnemo behind a local reverse proxy). */
  forceRemote: boolean;
  /** Explicit marker for the nonpublished Docker Compose backend. */
  containerBackend: boolean;
  port: number;
  /** Folder holding mnemo.db and workspaces/. */
  dataRoot: string;
  /** MNEMO_DATA_DIR (or --data-dir) chose the folder; the setup wizard can't change it. */
  dataRootFromEnv: boolean;
  /** Mnemo's own config folder (MNEMO_HOME, default ~/.mnemo): data folder choice, install record. */
  homeDir: string;
  /** Built web app to serve (MNEMO_WEB_DIR); unset in development (Vite serves it). */
  webDir?: string;
}

export const DEFAULT_PORT = 4321;
export const LOOPBACK_HOST = "127.0.0.1";

/** Where new installs keep their data. */
export function suggestedDataRoot(home = os.homedir()): string {
  return path.join(home, "Documents", "Mnemo Data");
}

/** Existing ~/Mnemo folders (v0.1) keep working; new installs get the suggested folder. */
export function defaultDataRoot(home = os.homedir()): string {
  const legacy = path.join(home, "Mnemo");
  return fs.existsSync(path.join(legacy, "mnemo.db")) ? legacy : suggestedDataRoot(home);
}

export function mnemoHome(env: NodeJS.ProcessEnv = process.env): string {
  const raw = env.MNEMO_HOME?.trim();
  return path.resolve(raw || path.join(os.homedir(), ".mnemo"));
}

const LocatorSchema = z.object({ dataDir: z.string().min(1).optional() });
export const LOCATOR_FILE = "config.json";

/** `<MNEMO_HOME>/config.json`: the data folder picked in the setup wizard. */
export function readLocator(homeDir: string): { dataDir?: string } {
  try {
    const parsed = LocatorSchema.safeParse(
      JSON.parse(fs.readFileSync(path.join(homeDir, LOCATOR_FILE), "utf8")),
    );
    if (parsed.success && parsed.data.dataDir) return { dataDir: parsed.data.dataDir };
  } catch {
    // missing or unreadable: defaults
  }
  return {};
}

export function writeLocator(homeDir: string, patch: { dataDir: string }): void {
  fs.mkdirSync(homeDir, { recursive: true });
  const next = { ...readLocator(homeDir), ...patch };
  const file = path.join(homeDir, LOCATOR_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, `${JSON.stringify(next, null, 2)}\n`);
  fs.renameSync(tmp, file);
}

/** Reads server config from env. Binds to loopback unless explicitly overridden. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const envHost = env.MNEMO_HOST?.trim();
  const rawPort = env.MNEMO_PORT?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`MNEMO_PORT must be an integer 1-65535, got "${rawPort ?? ""}"`);
  }
  const homeDir = mnemoHome(env);
  const rawRoot = env.MNEMO_DATA_DIR?.trim();
  const dataRoot = path.resolve(rawRoot || readLocator(homeDir).dataDir || defaultDataRoot());
  const webDir = env.MNEMO_WEB_DIR?.trim();
  return {
    host: envHost || LOOPBACK_HOST,
    hostFromEnv: Boolean(envHost),
    forceRemote: env.MNEMO_REMOTE === "1",
    containerBackend: env.MNEMO_PROXY_BACKEND === "container",
    port,
    dataRoot,
    dataRootFromEnv: Boolean(rawRoot),
    homeDir,
    ...(webDir ? { webDir: path.resolve(webDir) } : {}),
  };
}

/**
 * Desktop and independently configured proxies use a loopback backend. Only the explicitly
 * designated Docker backend may listen on the private container network.
 */
export function resolveListen(
  config: ServerConfig,
  remote: { enabled: boolean; host: string },
): { host: string; remote: boolean } {
  const host = config.hostFromEnv ? config.host : remote.enabled ? remote.host : LOOPBACK_HOST;
  if (!isLoopbackHost(host) && !config.containerBackend)
    throw new Error(
      "Direct LAN HTTP is unavailable. Run mnemo --http for local recovery or use managed HTTPS for remote access.",
    );
  return { host, remote: config.forceRemote || config.containerBackend };
}

const LOOPBACK = new Set(["127.0.0.1", "localhost", "::1", "[::1]"]);

export function isLoopbackHost(host: string): boolean {
  return LOOPBACK.has(host.toLowerCase());
}
