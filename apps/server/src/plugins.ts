import { createHash, randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { isDeepStrictEqual } from "node:util";
import {
  ConflictError,
  MNEMO_PLUGIN_API,
  NotFoundError,
  ValidationError,
  type PluginObject,
  type PluginStatus,
} from "@mnemo/core";
import type { MnemoArchivePluginObject } from "@mnemo/export";
import { z } from "zod";
import type { EventBus } from "./events.js";
import { parse } from "./http.js";
import { runPlugin } from "./plugin-runtime.js";
import type { Db } from "./storage/db.js";
import { isInside } from "./storage/fs-utils.js";

const manifestSchema = z.strictObject({
  name: z
    .string()
    .regex(/^(?:@[a-z0-9][a-z0-9_.-]*\/)?[a-z0-9][a-z0-9_.-]*$/)
    .max(80),
  version: z
    .string()
    .regex(/^\d+\.\d+\.\d+(?:-[\w.-]+)?(?:\+[\w.-]+)?$/)
    .max(80),
  mnemoApi: z.literal(MNEMO_PLUGIN_API),
  permissions: z
    .array(z.enum(["filesystem", "network"]))
    .max(2)
    .refine((items) => new Set(items).size === items.length, "Duplicate permission"),
});
const key = z.string().regex(/^[a-z][a-z0-9_]{0,30}$/);
const descriptionSchema = z.object({
  tools: z
    .array(
      z.object({
        name: key,
        description: z.string().min(1).max(1000),
        inputSchema: z.object({ type: z.literal("object") }).passthrough(),
      }),
    )
    .max(64),
  review: z.boolean(),
  exporters: z.array(key).max(20),
});
const objectId = z.uuid();
const title = z.string().trim().min(1).max(200);

interface Installed {
  status: PluginStatus & { manifest: z.output<typeof manifestSchema>; fingerprint: string };
  directory: string;
  source: string;
  description?: z.output<typeof descriptionSchema>;
}
type Tool = z.output<typeof descriptionSchema>["tools"][number];

function directories(root: string): string[] {
  if (!fs.existsSync(root)) return [];
  return fs
    .readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !entry.name.startsWith("."))
    .map((entry) => path.join(root, entry.name))
    .sort();
}

function readInside(directory: string, file: string, max: number): string {
  const root = fs.realpathSync(directory);
  const resolved = path.resolve(root, file);
  if (path.isAbsolute(file) || !isInside(root, resolved))
    throw new ValidationError("Plugin file is outside its directory");
  const target = fs.realpathSync(resolved);
  if (!isInside(root, target)) throw new ValidationError("Plugin file is outside its directory");
  const stat = fs.statSync(target);
  if (!stat.isFile() || stat.size > max)
    throw new ValidationError("Invalid or oversized plugin file");
  return fs.readFileSync(target, "utf8");
}

async function fetchText(raw: string): Promise<string> {
  const url = new URL(raw);
  if (url.protocol !== "https:" || url.username || url.password)
    throw new ValidationError("Plugin networking requires an HTTPS URL without credentials");
  const response = await fetch(url, { redirect: "error", signal: AbortSignal.timeout(3_000) });
  const reader = response.body?.getReader();
  if (!reader) return "";
  try {
    if (!response.ok) throw new Error("Plugin network request failed");
    const decoder = new TextDecoder();
    let text = "";
    let size = 0;
    for (;;) {
      const part = await reader.read();
      if (part.done) return text + decoder.decode();
      size += part.value.byteLength;
      if (size > 256 * 1024) throw new Error("Plugin network response is too large");
      text += decoder.decode(part.value, { stream: true });
    }
  } finally {
    await reader.cancel();
  }
}

export class Plugins {
  readonly #installed = new Map<string, Installed>();
  readonly #invalid: PluginStatus[] = [];

  constructor(
    readonly db: Db,
    readonly bus: EventBus,
  ) {}

  async load(dataRoot: string): Promise<void> {
    const root = path.join(dataRoot, "plugins");
    const modules = path.join(root, "node_modules");
    const candidates = [
      ...directories(root).filter((dir) => dir !== modules),
      ...directories(modules).flatMap((dir) =>
        path.basename(dir).startsWith("@") ? directories(dir) : dir,
      ),
    ];
    for (const directory of candidates) {
      if (isInside(modules, directory) && !fs.existsSync(path.join(directory, "mnemo.plugin.json")))
        continue;
      const label = path.relative(root, directory).split(path.sep).join("/");
      try {
        const manifest = parse(
          manifestSchema,
          JSON.parse(readInside(directory, "mnemo.plugin.json", 16_384)),
        );
        if (this.#installed.has(manifest.name)) throw new ValidationError("Duplicate plugin name");
        const source = readInside(directory, "dist/plugin.cjs", 2_000_000);
        const fingerprint = createHash("sha256")
          .update(JSON.stringify(manifest))
          .update(source)
          .digest("hex");
        const decision = this.db
          .prepare("SELECT allowed FROM plugin_permissions WHERE name = ? AND fingerprint = ?")
          .pluck()
          .get(manifest.name, fingerprint);
        const status: Installed["status"] = {
          directory: label,
          manifest,
          fingerprint,
          status:
            !manifest.permissions.length || decision === 1
              ? "active"
              : decision === 0
                ? "denied"
                : "pending",
        };
        const entry = { directory, source, status };
        this.#installed.set(manifest.name, entry);
        if (status.status === "active") await this.#activate(entry);
      } catch (err) {
        this.#invalid.push({ directory: label, status: "error", error: (err as Error).message });
      }
    }
  }

  async #activate(entry: Installed): Promise<void> {
    try {
      entry.description = parse(
        descriptionSchema,
        await runPlugin(entry.source, "describe", null, [], noBridge),
      );
      if (
        new Set(entry.description.tools.map((tool) => tool.name)).size !==
        entry.description.tools.length
      )
        throw new ValidationError("Duplicate plugin tool name");
    } catch (error) {
      entry.status.status = "error";
      entry.status.error = (error as Error).message;
    }
  }

  list(): PluginStatus[] {
    return Array.from(this.#installed.values(), (entry): PluginStatus => entry.status).concat(
      this.#invalid,
    );
  }

  async decide(name: string, fingerprint: string, allowed: boolean): Promise<PluginStatus> {
    const entry = this.#installed.get(name);
    if (!entry || fingerprint !== entry.status.fingerprint)
      throw new ConflictError("Plugin changed. Reload Settings to review its permissions.");
    if (!entry.status.manifest.permissions.length)
      throw new ValidationError("Plugin requests no permissions");
    this.db
      .prepare("INSERT OR REPLACE INTO plugin_permissions VALUES (?, ?, ?)")
      .run(name, fingerprint, Number(allowed));
    entry.status.status = allowed ? "pending" : "denied";
    delete entry.status.error;
    if (allowed) {
      await this.#activate(entry);
      const current = this.db
        .prepare("SELECT allowed FROM plugin_permissions WHERE name = ? AND fingerprint = ?")
        .pluck()
        .get(name, fingerprint);
      if (current === 1 && entry.status.status === "pending") entry.status.status = "active";
    }
    return entry.status;
  }

  active(name: string): Installed {
    const entry = this.#installed.get(name);
    if (!entry || entry.status.status !== "active" || !entry.description)
      throw new NotFoundError("Plugin is unavailable");
    return entry;
  }

  tools(): Tool[] {
    return [...this.#installed.values()].flatMap(({ status, description }) =>
      status.status === "active"
        ? (description?.tools ?? []).map((tool) => ({
            ...tool,
            name: toolName(status.manifest.name, tool.name),
          }))
        : [],
    );
  }

  objects(workspace: string, name: string): PluginObject[] {
    this.active(name);
    return this.#objects(workspace, name);
  }

  #objects(workspace: string, name: string): PluginObject[] {
    return (
      this.db
        .prepare(
          "SELECT id, title, data FROM plugin_objects WHERE workspace_id = ? AND plugin = ? ORDER BY title, id",
        )
        .all(workspace, name) as { id: string; title: string; data: string }[]
    ).map((row) => ({ ...row, type: name, data: JSON.parse(row.data) as unknown }));
  }

  get(workspace: string, name: string, id: string): PluginObject {
    const object = this.objects(workspace, name).find((item) => item.id === id);
    if (!object) throw new NotFoundError("Plugin object not found");
    return object;
  }

  async call(workspace: string, tool: string, args: unknown): Promise<unknown> {
    const entry = [...this.#installed.values()].find(
      ({ status, description }) =>
        status.status === "active" &&
        description?.tools.some(
          (candidate) => toolName(status.manifest.name, candidate.name) === tool,
        ),
    );
    if (!entry) throw new NotFoundError("Plugin tool is unavailable");
    const { name, permissions } = entry.status.manifest;
    const localName = entry.description?.tools.find(
      (candidate) => toolName(name, candidate.name) === tool,
    )?.name;
    const before = this.objects(workspace, name);
    const objects = new Map(before.map((object) => [object.id, object]));
    const changed = new Set<string>();
    const events: { name: string; data: unknown }[] = [];
    const result = await runPlugin(
      entry.source,
      "tool",
      { name: localName, args },
      permissions,
      (method, raw) => {
        this.active(name);
        const [arg, value] = parse(z.array(z.unknown()), raw);
        switch (method) {
          case "list":
            return [...objects.values()];
          case "get":
            return objects.get(parse(objectId, arg));
          case "save": {
            const input = parse(
              z.strictObject({ id: objectId.optional(), title, data: z.json() }),
              arg,
            );
            if (input.id && !objects.has(input.id))
              throw new NotFoundError("Plugin object not found");
            const id = input.id ?? randomUUID();
            const object = { ...input, id, type: name };
            objects.set(id, object);
            changed.add(id);
            return object;
          }
          case "remove": {
            const id = parse(objectId, arg);
            if (objects.delete(id)) changed.add(id);
            return null;
          }
          case "emit":
            events.push({ name: parse(key, arg), data: value });
            return null;
          case "file":
            if (permissions.includes("filesystem"))
              return readInside(entry.directory, parse(z.string(), arg), 256 * 1024);
            break;
          case "fetch":
            if (permissions.includes("network")) return fetchText(parse(z.string().max(4096), arg));
            break;
        }
        return noBridge();
      },
    );
    this.active(name);
    if (changed.size) {
      this.db.transaction(() => {
        if (JSON.stringify(this.#objects(workspace, name)) !== JSON.stringify(before))
          throw new ConflictError("Plugin objects changed. Retry the tool call.");
        for (const id of changed) {
          const object = objects.get(id);
          if (object) {
            this.db
              .prepare("INSERT OR REPLACE INTO plugin_objects VALUES (?, ?, ?, ?, ?)")
              .run(workspace, name, id, object.title, JSON.stringify(object.data));
          } else {
            this.db
              .prepare(
                "DELETE FROM plugin_objects WHERE workspace_id = ? AND plugin = ? AND id = ?",
              )
              .run(workspace, name, id);
            this.db
              .prepare(
                "DELETE FROM plugin_reviews WHERE workspace_id = ? AND plugin = ? AND object_id = ?",
              )
              .run(workspace, name, id);
          }
        }
      })();
      events.push({ name: "objects_changed", data: [...changed] });
    }
    for (const event of events)
      this.bus.emit({ kind: "plugin.event", workspaceId: workspace, plugin: name, ...event });
    return result;
  }

  archiveObject(workspace: string, name: string, id: string): MnemoArchivePluginObject {
    const object = this.get(workspace, name, id);
    return { ...object, version: this.active(name).status.manifest.version };
  }

  /** Objects of every active plugin in a subject, tagged with the exact plugin version. */
  archiveObjects(workspace: string): MnemoArchivePluginObject[] {
    return [...this.#installed.values()].flatMap(({ status, description }) =>
      status.status === "active" && description
        ? this.#objects(workspace, status.manifest.name).map((object) => ({
            ...object,
            version: status.manifest.version,
          }))
        : [],
    );
  }

  findArchiveObject(workspace: string, name: string, id: string): PluginObject | undefined {
    const row = this.db
      .prepare(
        "SELECT id, title, data FROM plugin_objects WHERE workspace_id = ? AND plugin = ? AND id = ? COLLATE NOCASE",
      )
      .get(workspace, name, id) as { id: string; title: string; data: string } | undefined;
    return row && { ...row, type: name, data: JSON.parse(row.data) as unknown };
  }

  /** Writes a preflighted archive object inside the caller's import transaction. */
  insertArchiveObject(
    workspace: string,
    { type, version, id, title, data }: MnemoArchivePluginObject,
  ) {
    this.#archivePlugin(type, version);
    this.db
      .prepare(
        "INSERT INTO plugin_objects (workspace_id, plugin, id, title, data) VALUES (?, ?, ?, ?, ?)",
      )
      .run(workspace, type, id, title, JSON.stringify(data));
  }

  #archivePlugin(type: string, version: string): Installed {
    const entry = this.#installed.get(type);
    if (!entry || entry.status.status !== "active" || !entry.description)
      throw new NotFoundError(
        `Plugin ${type} version ${version} is unavailable. Install and enable it to use this archive.`,
      );
    if (entry.status.manifest.version !== version)
      throw new ValidationError(`Plugin archive requires ${type} version ${version}`);
    return entry;
  }

  /** Preflight an archived object with the exact active plugin and no capabilities. */
  async validateArchiveObject({ type, version, data }: MnemoArchivePluginObject): Promise<void> {
    const entry = this.#archivePlugin(type, version);
    let validated: unknown;
    try {
      validated = await runPlugin(entry.source, "validateArchiveData", data, [], noBridge);
    } catch {
      throw new ValidationError(`Plugin ${type} rejected the archived object data`);
    }
    // Normal plugin saves persist the schema's output. Reject input that would be reshaped.
    if (!isDeepStrictEqual(validated, { data }))
      throw new ValidationError(`Plugin ${type} requires its stored object data format`);
    this.#archivePlugin(type, version);
  }

  async runAction(name: string, input: unknown, recordAttempt: (outcome: unknown) => void) {
    const result = await runPlugin(
      this.active(name).source,
      "action",
      input,
      [],
      (method, args) => {
        if (method !== "recordAttempt" || !Array.isArray(args) || args.length !== 1)
          return noBridge();
        recordAttempt(args[0]);
        return null;
      },
    );
    this.active(name);
    return result;
  }

  async run(name: string, operation: "render" | "review" | "export", input: unknown) {
    const result = await runPlugin(this.active(name).source, operation, input, [], noBridge);
    this.active(name);
    return result;
  }
}

function noBridge(): never {
  throw new ValidationError("Plugin capability is unavailable");
}

function toolName(plugin: string, name: string): string {
  const namespace = createHash("sha256").update(plugin).digest("hex").slice(0, 12);
  return `plugin_${plugin.split("/").at(-1)?.replaceAll(".", "_").slice(0, 12)}_${name}_${namespace}`;
}
