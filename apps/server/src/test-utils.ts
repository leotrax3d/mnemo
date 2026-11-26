import { createInput } from "@mnemo/core/fixtures";
import type { ObjectType } from "@mnemo/core";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createContext, type AppContext, type ContextOptions } from "./context.js";

/** A clock tests can move. */
export function testClock(start = "2026-11-26T09:00:00.000Z") {
  let t = new Date(start).getTime();
  return {
    now: () => new Date(t),
    advance(ms: number) {
      t += ms;
    },
    set(iso: string) {
      t = new Date(iso).getTime();
    },
  };
}

export function tempDir(): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), "mnemo-test-"));
}

export async function testContext(
  opts: Partial<ContextOptions> = {},
): Promise<AppContext & { cleanup(): Promise<void> }> {
  const dataRoot = opts.dataRoot ?? tempDir();
  const ctx = await createContext({
    watch: false,
    scheduler: { enableFuzz: false },
    ...opts,
    dataRoot,
  });
  return {
    ...ctx,
    async cleanup() {
      await ctx.close();
      fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5 });
    },
  };
}

/** A fixture as a create body: no id or timestamps. */
export function createBody(type: ObjectType): Record<string, unknown> {
  return createInput(type);
}

/** Resolves when `check` passes, polling every 25 ms. */
export async function waitFor(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const start = Date.now();
  while (!check()) {
    if (Date.now() - start > timeoutMs) throw new Error("waitFor timed out");
    await new Promise((r) => setTimeout(r, 25));
  }
}
