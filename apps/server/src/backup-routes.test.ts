import type { BackupInfo, BackupOverview, BackupSettings } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { buildApp } from "./app.js";
import { createContext } from "./context.js";
import { tempDir, testClock } from "./test-utils.js";

it("configures, creates, and restores backups from local Settings", async () => {
  const root = tempDir();
  const dataRoot = path.join(root, "data");
  const directory = path.join(root, "snapshots");
  const ctx = await createContext({ dataRoot, watch: false, now: testClock().now });
  const app = buildApp({ ctx, apiToken: "backup-test-token" });
  try {
    const marker = path.join(dataRoot, "structure.json");
    fs.writeFileSync(marker, '{"groups":[]}');
    const initial = await app.inject("/api/backups");
    expect(initial.json<BackupOverview>()).toEqual({
      local: true,
      settings: { directory: path.join(dataRoot, "backups"), daily: 7, weekly: 4 },
      snapshots: [],
    });
    const remote = { "x-forwarded-for": "203.0.113.42" };
    expect((await app.inject({ url: "/api/backups", headers: remote })).json()).toEqual({
      local: false,
    });
    expect(
      (await app.inject({ method: "POST", url: "/api/backups", headers: remote })).statusCode,
    ).toBe(403);
    expect(
      (
        await app.inject({
          method: "POST",
          url: "/api/backups",
          headers: { authorization: "Bearer backup-test-token" },
        })
      ).statusCode,
    ).toBe(403);
    const settings = await app.inject({
      method: "PUT",
      url: "/api/backups/settings",
      payload: { directory, daily: 2 },
    });
    expect(settings.json<BackupSettings>()).toEqual({ directory, daily: 2, weekly: 4 });

    const created = await app.inject({ method: "POST", url: "/api/backups", payload: {} });
    expect(created.statusCode).toBe(201);
    const snapshot = created.json<BackupInfo>();
    expect(fs.existsSync(path.join(directory, snapshot.id, "manifest.json"))).toBe(true);
    expect(await ctx.backups.createIfDue()).toBeNull();
    fs.writeFileSync(marker, '{"groups":["changed"]}');
    const restored = await app.inject({
      method: "POST",
      url: `/api/backups/${snapshot.id}/restore`,
      payload: {},
    });
    expect(restored.statusCode).toBe(201);
    const { destination } = restored.json<{ destination: string }>();
    expect(path.dirname(destination)).toBe(root);
    expect(fs.readFileSync(path.join(destination, "structure.json"), "utf8")).toBe('{"groups":[]}');
    expect(fs.readFileSync(marker, "utf8")).toBe('{"groups":["changed"]}');
  } finally {
    await app.close();
    await ctx.close();
    fs.rmSync(root, { recursive: true, force: true, maxRetries: 3 });
  }
});
