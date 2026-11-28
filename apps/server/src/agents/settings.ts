import { PROVIDER_IDS, type ProviderId, type UpdateProviderSettingsBody } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "../storage/fs-utils.js";

/**
 * `<dataRoot>/settings.json`: default provider and per-provider model / host / API key. Keys
 * are entered by the user, stored here only (mode 0600 where supported), sent only to their own
 * API, and never returned by the REST API. CLI logins are never read or stored.
 */
export const SETTINGS_FILE = "settings.json";

const ProviderSettings = z.object({
  model: z.string().optional(),
  apiKey: z.string().optional(),
  host: z.string().optional(),
  baseUrl: z.string().optional(),
});
export type ProviderSettings = z.infer<typeof ProviderSettings>;

const SettingsSchema = z.object({
  defaultProvider: z.enum(PROVIDER_IDS).default("claude-code"),
  providers: z.partialRecord(z.enum(PROVIDER_IDS), ProviderSettings).default({}),
  /** Setup wizard finished or skipped. */
  setupCompleted: z.boolean().default(false),
  /** Skip "ask before deleting" for Mnemo's own tools. Never widens what the agent CLI may do. */
  autoApprove: z.boolean().default(false),
});
export type Settings = z.infer<typeof SettingsSchema>;

export class SettingsStore {
  readonly #file: string;
  #cache: Settings;

  constructor(dataRoot: string) {
    this.#file = path.join(dataRoot, SETTINGS_FILE);
    this.#cache = this.#read();
  }

  #read(): Settings {
    try {
      const res = SettingsSchema.safeParse(JSON.parse(fs.readFileSync(this.#file, "utf8")));
      if (res.success) return res.data;
    } catch {
      // missing or unreadable: defaults
    }
    return SettingsSchema.parse({});
  }

  get(): Settings {
    return this.#cache;
  }

  provider(id: ProviderId): ProviderSettings {
    return this.#cache.providers[id] ?? {};
  }

  /** Setup flags (wizard finished, auto-approve). */
  updateFlags(patch: { setupCompleted?: boolean; autoApprove?: boolean }): Settings {
    const next: Settings = structuredClone(this.#cache);
    if (patch.setupCompleted !== undefined) next.setupCompleted = patch.setupCompleted;
    if (patch.autoApprove !== undefined) next.autoApprove = patch.autoApprove;
    this.#write(next);
    return next;
  }

  #write(next: Settings): void {
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    writeFileAtomic(this.#file, `${JSON.stringify(next, null, 2)}\n`);
    try {
      fs.chmodSync(this.#file, 0o600);
    } catch {
      // Windows ignores POSIX modes; the data root is user-owned.
    }
    this.#cache = next;
  }

  update(patch: UpdateProviderSettingsBody): Settings {
    const next: Settings = structuredClone(this.#cache);
    if (patch.defaultProvider) next.defaultProvider = patch.defaultProvider;
    for (const [id, p] of Object.entries(patch.providers ?? {}) as [
      ProviderId,
      NonNullable<UpdateProviderSettingsBody["providers"]>[ProviderId],
    ][]) {
      if (!p) continue;
      const merged: Record<string, string | undefined> = { ...next.providers[id] };
      for (const key of ["model", "apiKey", "host", "baseUrl"] as const) {
        const v = p[key];
        if (v === undefined) continue;
        merged[key] = v === null || v === "" ? undefined : v;
      }
      next.providers[id] = Object.fromEntries(
        Object.entries(merged).filter(([, v]) => v !== undefined),
      ) as ProviderSettings;
    }
    this.#write(next);
    return next;
  }
}
