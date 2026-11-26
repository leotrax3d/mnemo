export interface ServerConfig {
  host: string;
  port: number;
}

export const DEFAULT_PORT = 4321;

/** Reads server config from env. Binds to loopback unless explicitly overridden. */
export function readConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const host = env.MNEMO_HOST?.trim() || "127.0.0.1";
  const rawPort = env.MNEMO_PORT?.trim();
  const port = rawPort ? Number(rawPort) : DEFAULT_PORT;
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error(`MNEMO_PORT must be an integer 1-65535, got "${rawPort ?? ""}"`);
  }
  return { host, port };
}
