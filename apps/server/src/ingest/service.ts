/**
 * Ingest jobs: uploads, URLs and pasted text become sources (`sources/<id>/`), Anki and Notion
 * exports also become decks. Jobs run one at a time in the background; every state change is
 * pushed as an `ingest.job` event so the chat can show progress. Jobs live in memory only (the
 * results are files); the last few per workspace stay listable.
 */
import {
  ValidationError,
  NotFoundError,
  ingestKindFromName,
  newId,
  type IngestJobDto,
  type IngestJobKind,
  type IngestObjectRef,
  type ProviderId,
  type SourceKind,
} from "@mnemo/core";
import {
  TRANSCRIBE_PROMPT,
  extractDocx,
  extractHtmlDocument,
  extractImage,
  extractPdf,
  fetchUrl,
  importApkg,
  importNotion,
  tesseractTranscribe,
  type Extracted,
  type Progress,
  type Transcriber,
} from "@mnemo/ingest";
import type { AgentService } from "../agents/service.js";
import type { EventBus } from "../events.js";
import type { ReviewService } from "../reviews.js";
import type { NewSource, SourceStore } from "../storage/sources.js";
import type { Store } from "../storage/store.js";

/** Finished jobs kept per workspace for `GET /ingest`. */
const KEEP_JOBS = 30;
/** Notion exports can hold hundreds of pages; more than this is unlikely to be one course. */
const MAX_NOTION_PAGES = 200;
/** Progress events per job are throttled to this interval (the final state always goes out). */
const PROGRESS_MS = 150;

export interface IngestServiceOptions {
  store: Store;
  sources: SourceStore;
  reviews: ReviewService;
  agents: AgentService;
  bus: EventBus;
  now: () => Date;
  /** Replace the transcriber (tests). Default: vision provider, Tesseract as fallback. */
  transcriber?: (signal: AbortSignal) => Transcriber;
  /** Replace fetch for URL jobs (tests). */
  fetch?: (url: string, init?: RequestInit) => Promise<Response>;
}

type Input =
  | { type: "file"; name: string; bytes: Uint8Array }
  | { type: "url"; url: string }
  | { type: "text"; title: string; text: string };

interface Job {
  dto: IngestJobDto;
  input: Input;
  abort: AbortController;
  lastEmit: number;
}

export class IngestService {
  readonly #o: IngestServiceOptions;
  readonly #jobs = new Map<string, Job>();
  #queue: Promise<void> = Promise.resolve();

  constructor(o: IngestServiceOptions) {
    this.#o = o;
  }

  /* ---------------------------------------------------------- public API */

  upload(wsId: string, name: string, bytes: Uint8Array, sessionId?: string): IngestJobDto {
    this.#o.store.getWorkspace(wsId);
    const kind = ingestKindFromName(name);
    if (!kind) throw new ValidationError(`name: "${name}" is not a supported file type`);
    if (bytes.length === 0) throw new ValidationError("body: the file is empty");
    return this.#enqueue(wsId, kind, name, { type: "file", name, bytes }, sessionId);
  }

  url(wsId: string, url: string, sessionId?: string): IngestJobDto {
    this.#o.store.getWorkspace(wsId);
    const kind: IngestJobKind = /youtu\.?be/i.test(new URL(url).hostname) ? "youtube" : "web";
    return this.#enqueue(wsId, kind, url, { type: "url", url }, sessionId);
  }

  text(wsId: string, text: string, title?: string, sessionId?: string): IngestJobDto {
    this.#o.store.getWorkspace(wsId);
    const t = title ?? (text.trim().split("\n")[0] ?? "").replace(/^#+\s*/, "").slice(0, 80);
    return this.#enqueue(
      wsId,
      "text",
      t || "Pasted text",
      { type: "text", title: t || "Pasted text", text },
      sessionId,
    );
  }

  list(wsId: string): IngestJobDto[] {
    this.#o.store.getWorkspace(wsId);
    // The map keeps insertion order, so reversing gives newest first even for equal timestamps.
    return [...this.#jobs.values()]
      .filter((j) => j.dto.workspaceId === wsId)
      .map((j) => j.dto)
      .reverse();
  }

  get(wsId: string, id: string): IngestJobDto {
    const job = this.#jobs.get(id);
    if (!job || job.dto.workspaceId !== wsId) throw new NotFoundError(`job ${id} not found`);
    return job.dto;
  }

  cancel(wsId: string, id: string): IngestJobDto {
    const job = this.#jobs.get(id);
    if (!job || job.dto.workspaceId !== wsId) throw new NotFoundError(`job ${id} not found`);
    if (job.dto.status === "queued" || job.dto.status === "running") job.abort.abort();
    return job.dto;
  }

  /** Waits for all queued jobs (tests, shutdown). */
  idle(): Promise<void> {
    return this.#queue;
  }

  close(): Promise<void> {
    for (const j of this.#jobs.values()) j.abort.abort();
    return this.#queue;
  }

  /* ---------------------------------------------------------- jobs */

  #enqueue(
    wsId: string,
    kind: IngestJobKind,
    name: string,
    input: Input,
    sessionId?: string,
  ): IngestJobDto {
    const dto: IngestJobDto = {
      id: newId(),
      workspaceId: wsId,
      ...(sessionId ? { sessionId } : {}),
      name: name.slice(0, 300),
      kind,
      status: "queued",
      stage: "Waiting",
      sources: [],
      objects: [],
      warnings: [],
      createdAt: this.#o.now().toISOString(),
    };
    const job: Job = { dto, input, abort: new AbortController(), lastEmit: 0 };
    this.#jobs.set(dto.id, job);
    this.#prune(wsId);
    this.#emit(job, true);
    this.#queue = this.#queue.then(() => this.#run(job));
    return dto;
  }

  #prune(wsId: string): void {
    const done = [...this.#jobs.values()]
      .filter(
        (j) => j.dto.workspaceId === wsId && (j.dto.status === "done" || j.dto.status === "error"),
      )
      .sort((a, b) => a.dto.createdAt.localeCompare(b.dto.createdAt));
    for (const j of done.slice(0, Math.max(0, done.length - KEEP_JOBS)))
      this.#jobs.delete(j.dto.id);
  }

  #emit(job: Job, force = false): void {
    const now = Date.now();
    if (!force && now - job.lastEmit < PROGRESS_MS) return;
    job.lastEmit = now;
    // A copy, so listeners never see later mutations.
    this.#o.bus.emit({
      kind: "ingest.job",
      workspaceId: job.dto.workspaceId,
      job: structuredClone(job.dto),
    });
  }

  async #run(job: Job): Promise<void> {
    const { dto } = job;
    if (job.abort.signal.aborted) {
      this.#finish(job, new Error("cancelled"));
      return;
    }
    dto.status = "running";
    dto.stage = "Starting";
    this.#emit(job, true);
    const progress: Progress = (p) => {
      dto.stage = p.stage;
      if (p.total !== undefined) dto.progress = { done: p.done ?? 0, total: p.total };
      else delete dto.progress;
      this.#emit(job);
    };
    try {
      await this.#process(job, progress);
      this.#finish(job);
    } catch (err) {
      this.#finish(job, err as Error);
    }
  }

  #finish(job: Job, err?: Error): void {
    const { dto } = job;
    dto.finishedAt = this.#o.now().toISOString();
    delete dto.progress;
    // The input can be large; it isn't needed any more.
    job.input = { type: "text", title: "", text: "" };
    if (err) {
      dto.status = "error";
      dto.stage = job.abort.signal.aborted ? "Cancelled" : "Failed";
      dto.error = job.abort.signal.aborted
        ? "Cancelled."
        : ((err.message || "ingest failed").split("\n")[0] ?? "ingest failed");
    } else {
      dto.status = "done";
      dto.stage = "Done";
    }
    this.#emit(job, true);
  }

  #transcriber(job: Job): Transcriber {
    if (this.#o.transcriber) return this.#o.transcriber(job.abort.signal);
    const { agents } = this.#o;
    let provider: Promise<ProviderId | null> | null = null;
    let visionFailed = false;
    return async (image) => {
      provider ??= agents.visionProvider();
      const id = await provider;
      if (id && !visionFailed) {
        try {
          const r = await agents.transcribe({
            provider: id,
            systemPrompt: TRANSCRIBE_PROMPT,
            image: { mediaType: image.mediaType, data: Buffer.from(image.data).toString("base64") },
            signal: job.abort.signal,
          });
          return { markdown: r.markdown, engine: "vision", usage: r.usage };
        } catch (err) {
          if (job.abort.signal.aborted) throw err;
          // One failure (limit, network) switches the rest of this job to Tesseract.
          visionFailed = true;
          job.dto.warnings.push(
            `Vision transcription failed (${(err as Error).message.split("\n")[0]}); used offline OCR instead.`,
          );
        }
      }
      return tesseractTranscribe(image);
    };
  }

  #addSource(job: Job, src: NewSource): void {
    const summary = this.#o.sources.create(job.dto.workspaceId, src);
    job.dto.sources.push(summary);
  }

  #fromExtracted(
    job: Job,
    ex: Extracted,
    kind: SourceKind,
    fallbackTitle: string,
    original?: { name: string; bytes: Uint8Array },
  ): void {
    const { dto } = job;
    dto.warnings.push(...ex.warnings);
    if (ex.usage && (ex.usage.input || ex.usage.output)) {
      dto.usage = {
        input: (dto.usage?.input ?? 0) + ex.usage.input,
        output: (dto.usage?.output ?? 0) + ex.usage.output,
      };
    }
    const engines = new Set(ex.ocr?.map((o) => o.engine));
    this.#addSource(job, {
      title: ex.title ?? fallbackTitle,
      kind,
      markdown: ex.markdown,
      ...(original ? { original } : {}),
      ...(ex.url ? { url: ex.url } : {}),
      ...(ex.pages ? { pages: ex.pages } : {}),
      ...(ex.ocr?.length
        ? {
            ocr: {
              pages: ex.ocr.map((o) => o.page),
              engine: engines.size > 1 ? "mixed" : (engines.values().next().value ?? "tesseract"),
            },
          }
        : {}),
    });
  }

  async #process(job: Job, progress: Progress): Promise<void> {
    const { dto, input } = job;
    const signal = job.abort.signal;
    const decode = (b: Uint8Array) => new TextDecoder().decode(b);
    if (input.type === "text") {
      progress({ stage: "Chunking" });
      this.#addSource(job, { title: input.title, kind: "text", markdown: input.text });
      return;
    }
    if (input.type === "url") {
      const got = await fetchUrl(input.url, {
        signal,
        onProgress: progress,
        ...(this.#o.fetch ? { fetch: this.#o.fetch } : {}),
      });
      if (got.kind === "pdf") {
        dto.kind = "pdf";
        await this.#pdf(job, got.bytes, got.name, progress, input.url);
      } else {
        const kind: SourceKind =
          got.kind === "youtube" ? "youtube" : got.kind === "text" ? "text" : "web";
        this.#fromExtracted(job, got.extracted, kind, new URL(input.url).hostname);
      }
      return;
    }
    const { name, bytes } = input;
    const stem = name.replace(/\.[a-z0-9]+$/i, "");
    const original = { name, bytes };
    switch (dto.kind) {
      case "pdf":
        await this.#pdf(job, bytes, name, progress);
        return;
      case "image": {
        const ex = await extractImage(bytes, name, {
          transcribe: this.#transcriber(job),
          onProgress: progress,
        });
        this.#fromExtracted(job, ex, "image", stem, original);
        return;
      }
      case "markdown":
      case "text": {
        progress({ stage: "Chunking" });
        const text = decode(bytes);
        const h1 = /^#\s+(.+)$/m.exec(text)?.[1]?.trim();
        this.#addSource(job, { title: h1 ?? stem, kind: dto.kind, markdown: text, original });
        return;
      }
      case "html": {
        progress({ stage: "Converting the page" });
        this.#fromExtracted(job, extractHtmlDocument(decode(bytes)), "html", stem, original);
        return;
      }
      case "docx": {
        progress({ stage: "Converting the document" });
        this.#fromExtracted(job, await extractDocx(bytes, name), "docx", stem, original);
        return;
      }
      case "anki":
        this.#anki(job, bytes, progress);
        return;
      case "notion":
        this.#notion(job, bytes, name, progress);
        return;
      default:
        throw new ValidationError(`name: "${name}" is not a supported file type`);
    }
  }

  async #pdf(
    job: Job,
    bytes: Uint8Array,
    name: string,
    progress: Progress,
    url?: string,
  ): Promise<void> {
    const ex = await extractPdf(bytes, {
      transcribe: this.#transcriber(job),
      onProgress: progress,
      signal: job.abort.signal,
    });
    const stem = name.replace(/\.pdf$/i, "");
    this.#fromExtracted(
      job,
      { ...ex, title: ex.title ?? stem, ...(url ? { url } : {}) },
      "pdf",
      stem,
      { name, bytes },
    );
  }

  #createDeck(
    job: Job,
    title: string,
    cards: { card: object; tags?: string[] }[],
  ): { id: string; cardIds: string[] } {
    const tags = [...new Set(cards.flatMap((c) => c.tags ?? []))].slice(0, 30);
    const obj = this.#o.store.createObject(job.dto.workspaceId, {
      type: "deck",
      title: title.slice(0, 200),
      tags,
      cards: cards.map((c) => c.card),
    });
    if (obj.type !== "deck") throw new Error("unexpected object type");
    const ref: IngestObjectRef = {
      id: obj.id,
      type: "deck",
      title: obj.title,
      count: obj.cards.length,
    };
    job.dto.objects.push(ref);
    return { id: obj.id, cardIds: obj.cards.map((c) => c.id) };
  }

  #anki(job: Job, bytes: Uint8Array, progress: Progress): void {
    progress({ stage: "Reading the Anki collection" });
    const r = importApkg(bytes, this.#o.now());
    job.dto.warnings.push(...r.warnings);
    if (r.decks.length === 0) throw new Error("This Anki package has no cards Mnemo can import.");
    let scheduled = 0;
    r.decks.forEach((deck, i) => {
      progress({ stage: `Importing ${deck.name}`, done: i, total: r.decks.length });
      const created = this.#createDeck(job, deck.name, deck.cards);
      const states = deck.cards.flatMap((c, k) =>
        c.states.map((s) => ({
          itemId: created.cardIds[k] ?? "",
          direction: s.direction,
          state: s.state,
        })),
      );
      if (states.length)
        scheduled += this.#o.reviews.importStates(job.dto.workspaceId, created.id, states);
    });
    if (scheduled)
      job.dto.warnings.unshift(
        `Kept the review schedule of ${scheduled} card${scheduled === 1 ? "" : "s"}.`,
      );
  }

  #notion(job: Job, bytes: Uint8Array, name: string, progress: Progress): void {
    progress({ stage: "Reading the export" });
    const r = importNotion(bytes, name);
    job.dto.warnings.push(...r.warnings);
    const pages = r.pages.slice(0, MAX_NOTION_PAGES);
    if (r.pages.length > pages.length)
      job.dto.warnings.push(
        `Only the first ${MAX_NOTION_PAGES} of ${r.pages.length} pages were imported.`,
      );
    pages.forEach((p, i) => {
      progress({
        stage: `Importing ${p.title}`,
        done: i,
        total: pages.length + r.databases.length,
      });
      try {
        this.#addSource(job, { title: p.title, kind: "notion", markdown: p.markdown });
      } catch {
        // empty page
      }
    });
    for (const db of r.databases)
      this.#createDeck(
        job,
        db.title,
        db.cards.map((card) => ({ card })),
      );
  }
}
