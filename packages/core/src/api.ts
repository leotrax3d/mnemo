/**
 * REST contract shared by server and web. Bodies are Zod schemas (validated server-side);
 * responses are plain types.
 */
import { z } from "zod";
import { ObjectStyleSchema } from "./styles.js";
import type { ExamResultDto, PlanSummary } from "./study.js";
import { OBJECT_TYPES, type ObjectType } from "./object-types.js";
import { DIRECTIONS, GRADES, type Direction, type SrsState } from "./review.js";
import {
  IdSchema,
  OCCLUSION_MODES,
  PaletteHueSchema,
  SourceRefSchema,
  WORKSPACE_COLORS,
  type Workspace,
} from "./schemas.js";

/** Hard cap per item patch request. MCP tools use a tighter cap (25). */
export const MAX_ITEMS_PER_REQUEST = 500;

export const CreateWorkspaceBody = z.strictObject({
  name: z.string().trim().min(1, "empty").max(80),
  color: z.enum(WORKSPACE_COLORS).optional(),
});
export const UpdateWorkspaceBody = CreateWorkspaceBody.partial();

/**
 * New object: any valid object without `id`/`createdAt`/`updatedAt`. Item IDs are optional and
 * generated when missing. The full schema runs after IDs and timestamps are filled in.
 */
export const CreateObjectBody = z.looseObject({ type: z.enum(OBJECT_TYPES) });
/** Full replacement. `type` must match the stored object. */
export const ReplaceObjectBody = z.looseObject({ type: z.enum(OBJECT_TYPES) });

export const PatchObjectBody = z
  .strictObject({
    title: z.string().optional(),
    tags: z.array(z.string()).optional(),
    sourceRefs: z.array(SourceRefSchema).optional(),
    /** image_occlusion only (the object schema rejects it elsewhere). */
    mode: z.enum(OCCLUSION_MODES).optional(),
    /** mindmap only (the object schema rejects these elsewhere). */
    color: PaletteHueSchema.optional(),
    style: ObjectStyleSchema.optional(),
  })
  .refine((b) => Object.keys(b).length > 0, "nothing to change");

export const AddItemsBody = z.strictObject({
  items: z.array(z.unknown()).min(1, "empty").max(MAX_ITEMS_PER_REQUEST),
  position: z.number().int().min(0).optional(),
});
export const UpdateItemsBody = z.strictObject({
  items: z
    .array(z.looseObject({ id: IdSchema }))
    .min(1, "empty")
    .max(MAX_ITEMS_PER_REQUEST),
});
export const MindmapNodeEditBody = z.strictObject({
  nodeId: IdSchema,
  label: z.string().optional(),
  note: z.string().optional(),
  parentId: IdSchema.optional(),
  position: z.number().int().min(0).optional(),
});
export const RemoveItemsBody = z.strictObject({
  ids: z.array(IdSchema).min(1, "empty").max(MAX_ITEMS_PER_REQUEST),
});

export const ListObjectsQuery = z.strictObject({ type: z.enum(OBJECT_TYPES).optional() });

export const ReviewBody = z.strictObject({
  objectId: IdSchema,
  itemId: IdSchema,
  direction: z.enum(DIRECTIONS).default("fwd"),
  grade: z.enum(GRADES),
  durationMs: z.number().int().min(0).max(3_600_000).optional(),
});

export const DueQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(1000).default(100),
  newLimit: z.coerce.number().int().min(0).max(1000).default(20),
  objectId: IdSchema.optional(),
});

/** Due queue across all workspaces (each applies its own daily new-item budget). */
export const GlobalDueQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(1000).default(200),
  newLimit: z.coerce.number().int().min(0).max(1000).default(20),
});

export const StatsQuery = z.strictObject({
  days: z.coerce.number().int().min(1).max(366).default(30),
});

export const WeakQuery = z.strictObject({
  limit: z.coerce.number().int().min(1).max(100).default(10),
});

export const PaletteQuery = z.strictObject({
  q: z.string().trim().min(1, "empty").max(200),
  workspaceId: IdSchema.optional(),
  limit: z.coerce.number().int().min(1).max(20).default(6),
});

export const SearchQuery = z.strictObject({
  q: z.string().trim().min(1, "empty").max(200),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

/* ------------------------------------------------------------------ responses */

export interface ApiError {
  error: string;
}

export type WorkspaceDto = Workspace & { slug: string };

export interface ObjectSummary {
  id: string;
  type: ObjectType;
  title: string;
  tags: string[];
  itemCount: number;
  updatedAt: string;
  /** Lint score 0-100 for the quality badge. */
  quality: number;
}

export interface ItemsResult {
  ok: true;
  id: string;
  count: number;
  ids: string[];
}

export interface PendingItemRemoval {
  ok: true;
  status: "pending";
  id: string;
  proposalId: string;
}

/** Same shape as a pending removal: the agent's change waits for the user's review. */
export type PendingItemProposal = PendingItemRemoval;

/** One reviewed item: only the fields the proposal changes, before and after. */
export interface ItemChangeDiff {
  id: string;
  before: Record<string, unknown>;
  after: Record<string, unknown>;
}

export interface DueItem {
  objectId: string;
  itemId: string;
  direction: Direction;
  isNew: boolean;
  due: string;
}

/** Stored schedule of one review unit (units never reviewed are absent). */
export interface UnitState {
  itemId: string;
  direction: Direction;
  due: string;
  phase: SrsState["phase"];
}

export interface DueQueue {
  items: DueItem[];
  dueCount: number;
  newCount: number;
}

export interface ReviewResult {
  state: SrsState;
  /** Next due date per grade for the *new* state, for button labels. */
  preview: Record<(typeof GRADES)[number], string>;
}

/** A unit the learner struggles with: many lapses, low recall or recent "again" grades. */
export interface WeakItem {
  objectId: string;
  itemId: string;
  direction: Direction;
  /** Short preview of the prompt side (front / term), ≤ 80 chars. */
  text: string;
  lapses: number;
  /** Recall probability now, 0..1. */
  recall: number;
  /** "again" grades in the last 30 days (incorrect attempt outcomes for plugin items). */
  recentFails: number;
  /**
   * Learning-mode plugin name when the item comes from a plugin object. `objectId` is then the
   * plugin object UUID, `itemId` the plugin item ID and `direction` is always "fwd".
   */
  plugin?: string;
}

/** Graded learning-mode plugin attempts of one plugin over a time window. */
export interface PluginAttemptSummary {
  plugin: string;
  /** Recorded attempts (one per graded action). */
  attempts: number;
  /** Correct item outcomes across those attempts. */
  correct: number;
  /** Graded item outcomes across those attempts. */
  total: number;
}

export interface DailyStat {
  day: string;
  reviews: number;
  again: number;
  hard: number;
  good: number;
  easy: number;
  newItems: number;
  timeMs: number;
}

export interface WorkspaceStats {
  daily: DailyStat[];
  totals: { items: number; learned: number; due: number; reviews: number };
  /** Consecutive days with at least one review, ending today or yesterday. */
  streak: number;
  /** Plugin attempts over the requested days, by plugin name. */
  pluginAttempts?: PluginAttemptSummary[];
}

/** A due item of the global queue: the workspace is part of its identity. */
export interface QueueItem extends DueItem {
  workspaceId: string;
}

export interface GlobalDueQueue {
  items: QueueItem[];
  dueCount: number;
  newCount: number;
}

/** Days shown in the stats heatmap: 12 weeks. */
export const HEATMAP_DAYS = 84;
/** Days in the due forecast, starting today. */
export const FORECAST_DAYS = 7;

export interface WorkspaceDueSummary {
  id: string;
  name: string;
  color: Workspace["color"];
  /** Reviews due now. */
  due: number;
  /** New items available today (within the daily budget). */
  newCount: number;
  reviewedToday: number;
}

/** Stats page across all workspaces. */
export interface StatsOverview {
  /** Consecutive days with a review, ending today or yesterday. */
  streak: number;
  bestStreak: number;
  today: { due: number; newCount: number; reviewed: number };
  /** Share of review-phase cards remembered (not "again") in the last 30 days; null without data. */
  retention: number | null;
  /** One entry per local day, oldest first, ending today (`HEATMAP_DAYS` long). */
  heatmap: { day: string; reviews: number }[];
  /** Units due per day from today (`FORECAST_DAYS` long); today includes overdue units. */
  forecast: { day: string; due: number }[];
  workspaces: WorkspaceDueSummary[];
  /** Workspaces with a study plan, nearest exam first. */
  plans?: PlanSummary[];
  /** Latest exam simulation results. */
  exams?: ExamResultDto[];
  /** Plugin attempts in the last 30 days across all workspaces, by plugin name. */
  pluginAttempts?: PluginAttemptSummary[];
}

/** One item (card, entry, node…) matching a palette search. */
export interface ItemHit {
  workspaceId: string;
  objectId: string;
  objectTitle: string;
  type: ObjectType;
  itemId: string;
  snippet: string;
}

/** One source chunk matching a palette search. */
export interface SourceHit {
  workspaceId: string;
  sourceId: string;
  title: string;
  chunk: number;
  snippet: string;
}

export interface PaletteResults {
  objects: SearchHit[];
  items: ItemHit[];
  sources: SourceHit[];
}

export interface SearchHit {
  workspaceId: string;
  objectId: string;
  type: ObjectType;
  title: string;
  snippet: string;
}

/* ------------------------------------------------------------------ events */

export type ChangeOrigin = "api" | "external";

/** Pushed over the WebSocket at /api/events. */
export type ChangeEvent =
  | {
      kind: "workspace.created" | "workspace.updated" | "workspace.deleted";
      workspaceId: string;
      origin: ChangeOrigin;
    }
  | {
      kind: "object.created" | "object.updated" | "object.deleted";
      workspaceId: string;
      objectId: string;
      origin: ChangeOrigin;
    }
  | {
      kind: "object.invalid";
      workspaceId: string;
      objectId: string;
      error: string;
      origin: "external";
    }
  | {
      kind: "review.recorded";
      workspaceId: string;
      objectId: string;
      itemId: string;
      origin: "api";
    }
  | { kind: "index.rebuilt"; origin: ChangeOrigin };
