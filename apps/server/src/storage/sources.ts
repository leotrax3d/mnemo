import {
  NotFoundError,
  SourceChunksSchema,
  SourceMetaSchema,
  ValidationError,
  chunkMarkdown,
  extractSummary,
  isId,
  newId,
  toStableJson,
  type SourceChunk,
  type SourceChunkDto,
  type SourceHit,
  type SourceKind,
  type SourceMeta,
  type SourceOverview,
  type SourceSummary,
} from "@mnemo/core";
import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import {
  installArchiveSource,
  managedArchiveDir,
  sourceAlreadyInstalled,
} from "./archive-material-files.js";
import { readFileOrNull, safeJoin, writeFileAtomic } from "./fs-utils.js";
import type { Db } from "./db.js";
import { toFtsQuery, type Store } from "./store.js";

const SOURCES_DIR = "sources";
const META_FILE = "source.json";
const CHUNKS_FILE = "chunks.json";
const EXTRACTED_FILE = "extracted.md";

interface Loaded {
  meta: SourceMeta;
  chunks: SourceChunk[];
}

/**
 * Read access to `sources/<id>/` folders plus a plain-text import. Extraction of PDFs, web pages
 * etc. lives in @mnemo/ingest (later phase) and writes the same layout. Sources are read from disk
 * on demand; they can be large and agents only pull single chunks.
 */
export class SourceStore {
  readonly #store: Store;
  readonly #now: () => Date;
  /** Search index (sources_fts); without it, search returns nothing (some tests). */
  readonly #db: Db | undefined;

  constructor(store: Store, now: () => Date = () => new Date(), db?: Db) {
    this.#store = store;
    this.#now = now;
    this.#db = db;
  }

  /** Rebuilds the chunk search index from the files (on start). */
  reindex(): number {
    const db = this.#db;
    if (!db) return 0;
    let n = 0;
    db.transaction(() => {
      db.exec("DELETE FROM sources_fts");
      for (const ws of this.#store.listWorkspaces()) {
        for (const s of this.list(ws.id)) {
          const src = this.#load(ws.id, s.id);
          if (src) n += this.#index(ws.id, src);
        }
      }
    })();
    return n;
  }

  #index(wsId: string, { meta, chunks }: Loaded): number {
    const db = this.#db;
    if (!db) return 0;
    db.prepare("DELETE FROM sources_fts WHERE workspace_id = ? AND source_id = ?").run(
      wsId,
      meta.id,
    );
    const insert = db.prepare(
      "INSERT INTO sources_fts (title, text, workspace_id, source_id, chunk) VALUES (?, ?, ?, ?, ?)",
    );
    for (const c of chunks) insert.run(meta.title, c.text, wsId, meta.id, c.index);
    return chunks.length;
  }

  prepareArchiveSource(wsId: string, source: Loaded & { markdown: string; original?: Uint8Array }) {
    const { markdown, chunks, original } = source;
    // Exclude the transport ID so re-exporting an imported source preserves its identity.
    const metadata = { ...source.meta, id: "" };
    const hash = createHash("sha256").update(toStableJson([metadata, chunks, markdown]));
    if (original) hash.update(original);
    const id = "imp-" + hash.digest("hex").slice(0, 32);
    const meta = { ...source.meta, id };
    const files = new Map<string, Uint8Array>([
      [META_FILE, Buffer.from(toStableJson(meta))],
      [CHUNKS_FILE, Buffer.from(toStableJson(chunks))],
      [EXTRACTED_FILE, Buffer.from(markdown)],
    ]);
    if (original) {
      const name = meta.file;
      if (
        !name ||
        Array.from(name).some((char) => char.charCodeAt(0) < 32 || '<>:"/\\|?*'.includes(char)) ||
        [META_FILE, CHUNKS_FILE, EXTRACTED_FILE, ".", ".."].includes(name.toLowerCase())
      )
        throw new ValidationError("Archive original has an invalid filename");
      files.set(name, original);
    }
    const root = managedArchiveDir(
      this.#store.workspacesDir,
      path.basename(this.#store.workspaceDir(wsId)),
      false,
    );
    sourceAlreadyInstalled(safeJoin(managedArchiveDir(root, SOURCES_DIR, false), id), files);
    return {
      id,
      write: () => {
        installArchiveSource(managedArchiveDir(root, SOURCES_DIR, true), id, files);
        this.#db?.transaction(() => this.#index(wsId, { meta, chunks }))();
      },
    };
  }

  /** Source chunks matching `q`, best first. */
  search(q: string, opts: { workspaceId?: string; limit?: number } = {}): SourceHit[] {
    const match = toFtsQuery(q);
    if (!match || !this.#db) return [];
    return this.#db
      .prepare(
        `SELECT workspace_id AS workspaceId, source_id AS sourceId, title, chunk,
                snippet(sources_fts, 1, '**', '**', '…', 10) AS snippet
         FROM sources_fts
         WHERE sources_fts MATCH ? ${opts.workspaceId ? "AND workspace_id = ?" : ""}
         ORDER BY bm25(sources_fts, 3.0, 1.0)
         LIMIT ?`,
      )
      .all(
        ...[match, ...(opts.workspaceId ? [opts.workspaceId] : []), opts.limit ?? 20],
      ) as SourceHit[];
  }

  #root(wsId: string): string {
    return safeJoin(this.#store.workspaceDir(wsId), SOURCES_DIR);
  }

  #dir(wsId: string, id: string): string {
    if (!isId(id)) throw new ValidationError(`sourceId: invalid id "${id}"`);
    return safeJoin(this.#root(wsId), id);
  }

  #load(wsId: string, id: string): Loaded | null {
    const dir = this.#dir(wsId, id);
    const rawMeta = readFileOrNull(path.join(dir, META_FILE));
    const rawChunks = readFileOrNull(path.join(dir, CHUNKS_FILE));
    if (rawMeta === null || rawChunks === null) return null;
    try {
      const meta = SourceMetaSchema.safeParse(JSON.parse(rawMeta));
      const chunks = SourceChunksSchema.safeParse(JSON.parse(rawChunks));
      if (!meta.success || !chunks.success || meta.data.id !== id) return null;
      return { meta: meta.data, chunks: chunks.data };
    } catch {
      return null;
    }
  }

  #summary({ meta, chunks }: Loaded): SourceSummary {
    return {
      id: meta.id,
      title: meta.title,
      kind: meta.kind,
      chunks: chunks.length,
      chars: chunks.reduce((n, c) => n + c.text.length, 0),
      ...(meta.pages ? { pages: meta.pages } : {}),
    };
  }

  /** Valid sources, oldest first. Broken folders are skipped. */
  list(wsId: string): SourceSummary[] {
    const root = this.#root(wsId);
    let names: string[];
    try {
      names = fs.readdirSync(root);
    } catch {
      return [];
    }
    return names
      .filter(isId)
      .map((id) => this.#load(wsId, id))
      .filter((s): s is Loaded => s !== null)
      .sort((a, b) => a.meta.createdAt.localeCompare(b.meta.createdAt))
      .map((s) => this.#summary(s));
  }

  has(wsId: string): boolean {
    try {
      return fs.readdirSync(this.#root(wsId)).some(isId);
    } catch {
      return false;
    }
  }

  overview(wsId: string, id: string): SourceOverview {
    const src = this.#get(wsId, id);
    return {
      ...this.#summary(src),
      toc: src.chunks.map((c) => ({
        index: c.index,
        ...(c.heading ? { heading: c.heading } : {}),
        ...(c.page ? { page: c.page } : {}),
        chars: c.text.length,
      })),
    };
  }

  chunk(wsId: string, id: string, index: number): SourceChunkDto {
    const src = this.#get(wsId, id);
    const c = src.chunks.find((x) => x.index === index);
    if (!c) {
      throw new NotFoundError(`chunk: ${index} out of range (0-${src.chunks.length - 1})`);
    }
    return {
      sourceId: id,
      index: c.index,
      of: src.chunks.length,
      ...(c.heading ? { heading: c.heading } : {}),
      ...(c.page ? { page: c.page } : {}),
      text: c.text,
    };
  }

  #get(wsId: string, id: string): Loaded {
    const src = this.#load(wsId, id);
    if (!src) throw new NotFoundError(`source "${id}" not found`);
    return src;
  }

  /** Stores pasted text / Markdown as a source and chunks it. */
  importText(
    wsId: string,
    input: { title: string; text: string; kind: "text" | "markdown" },
  ): SourceSummary {
    return this.create(wsId, { title: input.title, kind: input.kind, markdown: input.text });
  }

  /**
   * Writes a new source folder: the original file (if any), `extracted.md`, `chunks.json`
   * and `source.json` (written last, so a half-written folder is never listed).
   */
  create(wsId: string, input: NewSource): SourceSummary {
    const chunks = chunkMarkdown(input.markdown);
    if (chunks.length === 0) throw new ValidationError("text: nothing to import");
    const file = input.original ? safeFileName(input.original.name) : undefined;
    const summary = extractSummary(input.markdown);
    const meta = SourceMetaSchema.parse({
      id: newId(),
      title: input.title.replace(/\s+/g, " ").trim().slice(0, 300) || "Untitled",
      kind: input.kind,
      createdAt: this.#now().toISOString(),
      ...(file ? { file } : {}),
      ...(input.url ? { url: input.url } : {}),
      ...(input.pages ? { pages: input.pages } : {}),
      ...(input.ocr?.pages.length ? { ocr: input.ocr } : {}),
      ...(summary ? { summary } : {}),
    });
    const dir = this.#dir(wsId, meta.id);
    fs.mkdirSync(dir, { recursive: true });
    if (input.original && file) writeFileAtomic(safeJoin(dir, file), input.original.bytes);
    writeFileAtomic(path.join(dir, EXTRACTED_FILE), input.markdown);
    writeFileAtomic(path.join(dir, CHUNKS_FILE), toStableJson(chunks));
    writeFileAtomic(path.join(dir, META_FILE), toStableJson(meta));
    this.#index(wsId, { meta, chunks });
    return this.#summary({ meta, chunks });
  }

  /** Absolute path of the stored original file, or null when the source has none. */
  originalPath(wsId: string, id: string): string | null {
    const { meta } = this.#get(wsId, id);
    if (!meta.file) return null;
    const file = safeJoin(this.#dir(wsId, id), meta.file);
    return fs.existsSync(file) ? file : null;
  }

  /** Meta (summary, pages) for the chat context block. */
  meta(wsId: string, id: string): SourceMeta {
    return this.#get(wsId, id).meta;
  }
}

export interface NewSource {
  title: string;
  kind: SourceKind;
  markdown: string;
  original?: { name: string; bytes: Uint8Array } | undefined;
  url?: string | undefined;
  pages?: number | undefined;
  ocr?: SourceMeta["ocr"] | undefined;
}

/** Keeps a user file name readable but safe: no separators, no reserved names, ≤ 120 chars. */
export function safeFileName(name: string): string {
  const base = [...(name.split(/[\\/]/).pop() ?? "")]
    .map((c) => (c.charCodeAt(0) < 32 || '<>:"|?*'.includes(c) ? "_" : c))
    .join("")
    .replace(/^\.+/, "")
    .trim();
  const ext = /\.[A-Za-z0-9]{1,8}$/.exec(base)?.[0] ?? "";
  let stem = base.slice(0, base.length - ext.length).slice(0, 120 - ext.length) || "original";
  if (/^(con|prn|aux|nul|com\d|lpt\d)$/i.test(stem)) stem = `_${stem}`;
  // Never collide with Mnemo's own files.
  if ([META_FILE, CHUNKS_FILE, EXTRACTED_FILE].includes(`${stem}${ext}`.toLowerCase()))
    stem = `original-${stem}`;
  return `${stem}${ext}`;
}
