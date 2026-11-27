import fs from "node:fs";
import path from "node:path";
import { z } from "zod";
import { writeFileAtomic } from "../storage/fs-utils.js";

/**
 * `<dataRoot>/remote.json`: whether Mnemo listens on the network (applied at start) and the
 * argon2id password hash. Mode 0600 where supported. Sessions live in mnemo.db.
 */
export const REMOTE_FILE = "remote.json";

const RemoteSettingsSchema = z.object({
  enabled: z.boolean().default(false),
  /** Address to bind when enabled. */
  host: z.string().default("0.0.0.0"),
  passwordHash: z.string().optional(),
});
export type RemoteSettings = z.infer<typeof RemoteSettingsSchema>;

export class RemoteStore {
  readonly #file: string;
  #cache: RemoteSettings;

  constructor(dataRoot: string) {
    this.#file = path.join(dataRoot, REMOTE_FILE);
    this.#cache = this.#read();
  }

  #read(): RemoteSettings {
    try {
      const res = RemoteSettingsSchema.safeParse(JSON.parse(fs.readFileSync(this.#file, "utf8")));
      if (res.success) return res.data;
    } catch {
      // missing or unreadable: defaults (off)
    }
    return RemoteSettingsSchema.parse({});
  }

  get(): RemoteSettings {
    return this.#cache;
  }

  update(patch: Partial<RemoteSettings>): RemoteSettings {
    const next = RemoteSettingsSchema.parse({ ...this.#cache, ...patch });
    fs.mkdirSync(path.dirname(this.#file), { recursive: true });
    writeFileAtomic(this.#file, `${JSON.stringify(next, null, 2)}\n`);
    try {
      fs.chmodSync(this.#file, 0o600);
    } catch {
      // Windows ignores POSIX modes; the data root is user-owned.
    }
    this.#cache = next;
    return next;
  }
}
