import { spawnSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const composeFile = fileURLToPath(new URL("../../../compose.yaml", import.meta.url));
const canCheckCompose =
  spawnSync("docker", ["compose", "version"], { windowsHide: true }).status === 0;
const fixtures = {
  MNEMO_SERVER_HOST: "mnemo.example.com",
  MNEMO_PASSWORD: "local-test-fixture-password",
};

function config(overrides: NodeJS.ProcessEnv = {}) {
  return spawnSync("docker", ["compose", "-f", composeFile, "config", "--format", "json"], {
    encoding: "utf8",
    env: { ...process.env, ...fixtures, ...overrides },
    windowsHide: true,
  });
}

describe.skipIf(!canCheckCompose)("home-server deployment", () => {
  it.each(["local", "public"])("publishes only Caddy's HTTPS port with %s TLS", (mode) => {
    const result = config({ MNEMO_TLS_MODE: mode });
    expect(result.status).toBe(0);
    const { services } = JSON.parse(result.stdout) as {
      services: Record<
        string,
        {
          environment?: Record<string, string>;
          network_mode?: string;
          ports?: { target: number; published: string }[];
          volumes?: { target: string; source: string }[];
        }
      >;
    };
    expect(services.mnemo?.ports ?? []).toEqual([]);
    expect(services.mnemo?.network_mode).not.toBe("host");
    expect(services.mnemo?.environment?.MNEMO_REMOTE).toBe("1");
    expect(services.https?.ports).toEqual([
      expect.objectContaining({ target: 443, published: "443" }),
    ]);
    expect(services.https?.environment?.MNEMO_TLS_MODE).toBe(mode);
    expect(services.https?.volumes).toEqual(
      expect.arrayContaining([expect.objectContaining({ target: "/data", source: "caddy-data" })]),
    );
  });

  it("refuses to start Compose without a server host or login password", () => {
    expect(config({ MNEMO_SERVER_HOST: "" }).status).not.toBe(0);
    expect(config({ MNEMO_PASSWORD: "" }).status).not.toBe(0);
  });
});
