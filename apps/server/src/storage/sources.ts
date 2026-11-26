import {
  NotFoundError,
  SourceChunksSchema,
  SourceMetaSchema,
  ValidationError,
  chunkMarkdown,
  isId,
  newId,
  toStableJson,
  type SourceChunk,
  type SourceChunkDto,
  type SourceMeta,
  type SourceOverview,
  type SourceSummary,
} from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { readFileOrNull, safeJoin, writeFileAtomic } from "./fs-utils.js";
import type { Store } from "./store.js";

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

  constructor(store: Store, now: () => Date = () => new Date()) {
    this.#store = store;
    this.#now = now;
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
    const meta = SourceMetaSchema.parse({
      id: newId(),
      title: input.title,
      kind: input.kind,
      createdAt: this.#now().toISOString(),
    });
    const chunks = chunkMarkdown(input.text);
    if (chunks.length === 0) throw new ValidationError("text: nothing to import");
    const dir = this.#dir(wsId, meta.id);
    fs.mkdirSync(dir, { recursive: true });
    writeFileAtomic(path.join(dir, EXTRACTED_FILE), input.text);
    writeFileAtomic(path.join(dir, CHUNKS_FILE), toStableJson(chunks));
    writeFileAtomic(path.join(dir, META_FILE), toStableJson(meta));
    return this.#summary({ meta, chunks });
  }
}
