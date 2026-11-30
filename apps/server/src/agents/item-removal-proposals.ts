import {
  addItems,
  ConflictError,
  editMindmapNode,
  IdSchema,
  MAX_ITEMS_PER_REQUEST,
  NotFoundError,
  newId,
  ValidationError,
  type ItemChangeDiff,
  type MindmapNodeEdit,
} from "@mnemo/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { parse } from "../http.js";
import { AGENT_TURN_PROOF_HEADER } from "./service.js";

const MAX_PENDING = 200;
const MAX_DECIDED = 100;
const MAX_OUTCOMES = 5;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ObjectParams = z.strictObject({ wsId: IdSchema, id: IdSchema });
const ProposalParams = ObjectParams.extend({ proposalId: IdSchema });
const ReviewBody = z.strictObject({
  decision: z.enum(["accept", "reject"]),
  expectedRevision: z.string().regex(/^[0-9a-f]{64}$/),
  /** Accept only these items of an update or addition proposal. */
  itemIds: z.array(IdSchema).min(1, "empty").max(MAX_ITEMS_PER_REQUEST).optional(),
});

interface RemovalRow {
  id: string;
  objectId: string;
  turnId: string;
  baseRevision: string;
  requestedIds: string;
  itemCount: number;
  createdAt: number;
  state: "pending" | "accepted" | "rejected";
  kind: ProposalKind;
  payload: string | null;
  acceptedIds: string | null;
}

export type ProposalKind = "remove-items" | "update-items" | "add-items" | "mindmap-node";
/** Exact agent patches plus the diff the user reviewed. */
interface UpdatePayload {
  patches: unknown[];
  diff: ItemChangeDiff[];
}
/** Items to append (with their previewed ids where the type allows) plus the reviewed diff. */
interface AddPayload {
  items: unknown[];
  position?: number;
  diff: ItemChangeDiff[];
}
interface NodePayload {
  edit: MindmapNodeEdit;
  diff: ItemChangeDiff[];
}
export type ProposalChange =
  | { kind: "remove-items"; ids: readonly string[] }
  | { kind: "update-items"; ids: readonly string[]; payload: UpdatePayload }
  | { kind: "add-items"; ids: readonly string[]; payload: AddPayload }
  | { kind: "mindmap-node"; ids: readonly string[]; payload: NodePayload };

const projection = `id, object_id AS objectId, turn_id AS turnId, base_revision AS baseRevision,
  requested_ids AS requestedIds, item_count AS itemCount, created_at AS createdAt, state, kind,
  payload, accepted_ids AS acceptedIds`;

function itemIds(proposal: RemovalRow): string[] {
  return JSON.parse(proposal.requestedIds) as string[];
}

function payloadOf<T>(proposal: RemovalRow): T {
  return JSON.parse(proposal.payload ?? "{}") as T;
}

function idOf(value: unknown): string | undefined {
  if (typeof value !== "object" || value === null || !("id" in value)) return undefined;
  return typeof value.id === "string" ? value.id : undefined;
}

/** Keeps the list entries whose id the user selected; rejects selections outside the proposal. */
function selectItems(proposal: RemovalRow, list: unknown[], selected: readonly string[]) {
  const known = new Set(itemIds(proposal));
  const unknown = selected.find((id) => !known.has(id));
  if (unknown !== undefined)
    throw new ValidationError(`itemIds: "${unknown}" is not part of this proposal`);
  const wanted = new Set(selected);
  const kept = list.filter((entry) => {
    const id = idOf(entry);
    return id !== undefined && wanted.has(id);
  });
  if (kept.length === 0)
    throw new ValidationError("itemIds: this proposal can only be accepted as a whole");
  return kept;
}

const KIND_LABEL: Record<ProposalKind, string> = {
  "remove-items": "removal",
  "update-items": "edit",
  "add-items": "addition",
  "mindmap-node": "node edit",
};

export class ItemRemovalProposals {
  constructor(private readonly ctx: Pick<AppContext, "db" | "store" | "now">) {}

  enqueue(
    subjectId: string,
    objectId: string,
    turnId: string,
    change: readonly string[] | ProposalChange,
    preview: { baseRevision: string; itemCount: number },
  ): string {
    const proposal: ProposalChange = Array.isArray(change)
      ? { kind: "remove-items", ids: change }
      : (change as ProposalChange);
    const ids = proposal.ids;
    const payload = proposal.kind === "remove-items" ? null : JSON.stringify(proposal.payload);
    const { db, now } = this.ctx;
    return db
      .transaction(() => {
        const time = now().getTime();
        db.prepare("DELETE FROM item_removal_proposals WHERE created_at < ?").run(time - TTL_MS);
        db.prepare(
          `DELETE FROM item_removal_proposals WHERE id IN (
          SELECT id FROM item_removal_proposals WHERE state <> 'pending'
          ORDER BY created_at DESC, id DESC LIMIT -1 OFFSET ?)`,
        ).run(MAX_DECIDED);
        const encoded = JSON.stringify(ids);
        const prior = db
          .prepare(
            `SELECT id FROM item_removal_proposals WHERE subject_id = ? AND object_id = ?
          AND turn_id = ? AND base_revision = ? AND requested_ids = ? AND state = 'pending'
          AND kind = ? AND payload IS ?`,
          )
          .get(
            subjectId,
            objectId,
            turnId,
            preview.baseRevision,
            encoded,
            proposal.kind,
            payload,
          ) as { id: string } | undefined;
        if (prior) return prior.id;

        const pending = db
          .prepare("SELECT COUNT(*) FROM item_removal_proposals WHERE state = 'pending'")
          .pluck()
          .get() as number;
        if (pending >= MAX_PENDING)
          throw new ConflictError("The proposal queue is full. Review pending changes first.");

        const id = newId();
        db.prepare(
          `INSERT INTO item_removal_proposals
          (id, subject_id, object_id, turn_id, base_revision, requested_ids, item_count, created_at,
          kind, payload)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        ).run(
          id,
          subjectId,
          objectId,
          turnId,
          preview.baseRevision,
          encoded,
          preview.itemCount,
          time,
          proposal.kind,
          payload,
        );
        return id;
      })
      .immediate();
  }

  list(subjectId: string, objectId: string) {
    const { db, store, now } = this.ctx;
    store.getWorkspace(subjectId);
    const proposals = db
      .prepare(
        `SELECT ${projection} FROM item_removal_proposals
        WHERE subject_id = ? AND object_id = ? AND created_at >= ? AND state = 'pending'
        ORDER BY created_at DESC, id DESC`,
      )
      .all(subjectId, objectId, now().getTime() - TTL_MS) as RemovalRow[];
    return proposals.map((proposal) => ({
      id: proposal.id,
      kind: proposal.kind,
      ...(proposal.kind !== "remove-items" && proposal.payload
        ? { diff: payloadOf<{ diff: ItemChangeDiff[] }>(proposal).diff }
        : {}),
      status: "pending" as const,
      baseRevision: proposal.baseRevision,
      ids: itemIds(proposal),
      itemCount: proposal.itemCount,
      createdAt: new Date(proposal.createdAt).toISOString(),
    }));
  }

  decide(
    subjectId: string,
    objectId: string,
    proposalId: string,
    { decision, expectedRevision, itemIds: selected }: z.output<typeof ReviewBody>,
  ) {
    const { db, store, now } = this.ctx;
    return db
      .transaction(() => {
        const proposal = db
          .prepare(
            `SELECT ${projection} FROM item_removal_proposals
          WHERE id = ? AND subject_id = ? AND object_id = ? AND created_at >= ?`,
          )
          .get(proposalId, subjectId, objectId, now().getTime() - TTL_MS) as RemovalRow | undefined;
        if (!proposal) throw new NotFoundError("Proposal not found.");
        if (proposal.baseRevision !== expectedRevision)
          throw new ConflictError("The reviewed revision does not match this proposal.");

        const target = decision === "accept" ? "accepted" : "rejected";
        if (selected && target === "rejected")
          throw new ValidationError("itemIds: only an acceptance can pick items");
        if (
          selected &&
          proposal.kind !== "update-items" &&
          proposal.kind !== "add-items" &&
          selected.length !== itemIds(proposal).length
        )
          throw new ValidationError("itemIds: this proposal can only be accepted as a whole");
        if (proposal.state !== "pending" && proposal.state !== target)
          throw new ConflictError("This proposal already has a decision.");
        if (proposal.state === "pending") {
          // The journal can outlive a rolled-back SQLite transaction after a crash.
          const recorded = store.hasAcceptedItemRemoval(subjectId, objectId, proposalId);
          if (recorded && target === "rejected")
            throw new ConflictError("This proposal was already applied.");
          let accepted: string[] | null = null;
          if (!recorded && target === "accepted") {
            accepted = this.#apply(subjectId, objectId, proposal, expectedRevision, selected);
          }
          db.prepare(
            `UPDATE item_removal_proposals SET state = ?, decided_at = ?, accepted_ids = ?,
            delivered = 0 WHERE id = ?`,
          ).run(target, now().getTime(), accepted && JSON.stringify(accepted), proposalId);
        }
        return target === "accepted"
          ? { status: target, operationId: proposalId }
          : { status: target };
      })
      .immediate();
  }

  /** Applies the reviewed change (or the selected part) and returns the accepted item ids. */
  #apply(
    subjectId: string,
    objectId: string,
    proposal: RemovalRow,
    expectedRevision: string,
    selected: readonly string[] | undefined,
  ): string[] {
    const { store } = this.ctx;
    const commit = (op: Parameters<typeof store.acceptReviewedChange>[5]) =>
      store.acceptReviewedChange(
        subjectId,
        objectId,
        expectedRevision,
        proposal.turnId,
        proposal.id,
        op,
      );
    switch (proposal.kind) {
      case "update-items": {
        const all = payloadOf<UpdatePayload>(proposal).patches;
        const patches = selected ? selectItems(proposal, all, selected) : all;
        store.acceptItemUpdate(
          subjectId,
          objectId,
          patches,
          expectedRevision,
          proposal.turnId,
          proposal.id,
        );
        return selected ? [...selected] : itemIds(proposal);
      }
      case "add-items": {
        const { items, position } = payloadOf<AddPayload>(proposal);
        const list = selected ? selectItems(proposal, items, selected) : items;
        commit((data, time) => addItems(data, list, time, position));
        return selected ? [...selected] : itemIds(proposal);
      }
      case "mindmap-node": {
        const { edit } = payloadOf<NodePayload>(proposal);
        commit((data, time) => editMindmapNode(data, edit, time));
        return itemIds(proposal);
      }
      case "remove-items":
        store.acceptItemRemoval(
          subjectId,
          objectId,
          itemIds(proposal),
          expectedRevision,
          proposal.turnId,
          proposal.id,
        );
        return itemIds(proposal);
    }
  }

  /**
   * One short line per decision the agent has not heard about yet, oldest first, marked as
   * delivered. Feeds `userChanges` in the next turn's context block, so it stays tiny.
   */
  takeOutcomes(subjectId: string): string[] {
    const { db, store } = this.ctx;
    return db
      .transaction(() => {
        const rows = db
          .prepare(
            `SELECT ${projection} FROM item_removal_proposals
            WHERE subject_id = ? AND state <> 'pending' AND delivered = 0
            ORDER BY decided_at, id`,
          )
          .all(subjectId) as RemovalRow[];
        if (rows.length === 0) return [];
        db.prepare(
          `UPDATE item_removal_proposals SET delivered = 1
          WHERE subject_id = ? AND state <> 'pending' AND delivered = 0`,
        ).run(subjectId);
        const lines = rows.slice(-MAX_OUTCOMES).map((row) => {
          let title = row.objectId;
          try {
            title = store.getObject(subjectId, row.objectId).title;
          } catch {
            // The object is gone; its id is enough.
          }
          if (title.length > 40) title = title.slice(0, 39) + "…";
          const total = itemIds(row).length;
          const accepted = row.acceptedIds ? (JSON.parse(row.acceptedIds) as string[]) : [];
          const part =
            row.state === "accepted" && accepted.length < total
              ? ` (${accepted.length} of ${total} items: ${accepted.slice(0, 5).join(", ")})`
              : "";
          return `user ${row.state} your ${KIND_LABEL[row.kind]} proposal ${row.id} on "${title}"${part}`;
        });
        if (rows.length > MAX_OUTCOMES)
          lines.unshift(`${rows.length - MAX_OUTCOMES} older proposal decisions omitted`);
        return lines;
      })
      .immediate();
  }
}

function requireReviewer(req: FastifyRequest): void {
  // BuildApp already enforces the same-origin loopback or remote login and CSRF rules.
  if (req.headers.authorization !== undefined || req.headers[AGENT_TURN_PROOF_HEADER] !== undefined)
    throw Object.assign(new Error("Open Mnemo to review this proposal."), { statusCode: 403 });
}

export function registerItemRemovalProposalRoutes(
  api: FastifyInstance,
  proposals: ItemRemovalProposals,
): void {
  for (const namespace of ["subjects", "workspaces"]) {
    const base = "/" + namespace + "/:wsId/objects/:id/proposals";
    api.get(base, (req) => {
      requireReviewer(req);
      const { wsId, id } = parse(ObjectParams, req.params);
      return proposals.list(wsId, id);
    });
    api.post(base + "/:proposalId", (req) => {
      requireReviewer(req);
      const { wsId, id, proposalId } = parse(ProposalParams, req.params);
      return proposals.decide(wsId, id, proposalId, parse(ReviewBody, req.body));
    });
  }
}
