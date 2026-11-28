import { defineConfig, devices } from "@playwright/test";

/**
 * Smoke test of the main flow against the real server (built web app, real ingest, real MCP
 * tools) with a scripted fake Ollama instead of a model. Run: `pnpm e2e:smoke` (builds first).
 */
const PORT = 4499;

export default defineConfig({
  testDir: "./e2e/smoke",
  testMatch: "**/*.smoke.ts",
  reporter: process.env.CI ? "github" : "list",
  timeout: 90_000,
  workers: 1, // The smoke tests share one server and setup state.
  use: {
    baseURL: `http://127.0.0.1:${PORT}`,
    trace: "retain-on-failure",
    reducedMotion: "reduce",
    ...devices["Desktop Chrome"],
    viewport: { width: 1440, height: 900 },
  },
  webServer: {
    command: "node e2e/smoke/start.mjs",
    url: `http://127.0.0.1:${PORT}/api/health`,
    env: { SMOKE_PORT: String(PORT) },
    reuseExistingServer: false,
    timeout: 60_000,
  },
});
