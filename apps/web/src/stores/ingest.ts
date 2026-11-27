import type { IngestJobDto } from "@mnemo/core";
import { create } from "zustand";

/**
 * Live ingest jobs (from `ingest.job` events) and, per workspace, the jobs attached to the message
 * being written. Server state stays on the server; this only mirrors the event stream for the UI.
 */
interface IngestState {
  jobs: Record<string, IngestJobDto>;
  attached: Record<string, string[]>;
  upsert(job: IngestJobDto): void;
  attach(wsId: string, jobId: string): void;
  detach(wsId: string, jobId: string): void;
  clear(wsId: string): void;
}

/** Newer events win; an older snapshot (e.g. the POST answer after a fast event) is ignored. */
const RANK: Record<IngestJobDto["status"], number> = { queued: 0, running: 1, done: 2, error: 2 };

export const useIngest = create<IngestState>((set) => ({
  jobs: {},
  attached: {},
  upsert: (job) =>
    set((s) => {
      const cur = s.jobs[job.id];
      if (cur && RANK[cur.status] > RANK[job.status]) return s;
      return { jobs: { ...s.jobs, [job.id]: job } };
    }),
  attach: (wsId, jobId) =>
    set((s) => {
      const list = s.attached[wsId] ?? [];
      return list.includes(jobId) ? s : { attached: { ...s.attached, [wsId]: [...list, jobId] } };
    }),
  detach: (wsId, jobId) =>
    set((s) => ({
      attached: { ...s.attached, [wsId]: (s.attached[wsId] ?? []).filter((id) => id !== jobId) },
    })),
  clear: (wsId) => set((s) => ({ attached: { ...s.attached, [wsId]: [] } })),
}));
