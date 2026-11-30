import { ConflictError, IdSchema, NotFoundError, newId, type ItemChangeDiff } from "@mnemo/core";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import type { AppContext } from "../context.js";
import { parse } from "../http.js";
import { AGENT_TURN_PROOF_HEADER } from "./service.js";

const MAX_PENDING = 200;
const MAX_DECIDED = 100;
const TTL_MS = 7 * 24 * 60 * 60 * 1000;
const ObjectParams = z.strictObject({ wsId: IdSchema, id: IdSchema });
const ProposalParams = ObjectParams.extend({ proposalId: IdSchema });
const ReviewBody = z.strictObject({
  decision: z.enum(["accept", "reject"]),
  expectedRevision: z.string().regex(/^[0-9a-f]{64}$/),
});

interface RemovalRow {
  id: string;
  turnId: string;
  baseRevision: string;
  requestedIds: string;
  itemCount: number;
  createdAt: number;
  state: "pending" | "accepted" | "rejected";
  kind: ProposalKind;
  payload: string | null;
}

type ProposalKind = "remove-items" | "update-items";
/** Exact agent patches plus the diff the user reviewed. */
interface UpdatePayload {
  patches: unknown[];
  diff: ItemChangeDiff[];
}
export type ProposalChange =
  | { kind: "remove-items"; ids: readonly string[] }
  | { kind: "update-items"; ids: readonly string[]; payload: UpdatePayload };

const projection = `id, turn_id AS turnId, base_revision AS baseRevision,
  requested_ids AS requestedIds, item_count AS itemCount, created_at AS createdAt, state, kind, payload`;

function itemIds(proposal: RemovalRow): string[] {
  return JSON.parse(proposal.requestedIds) as string[];
}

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
    const payload = proposal.kind === "update-items" ? JSON.stringify(proposal.payload) : null;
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
      ...(proposal.kind === "update-items" && proposal.payload
        ? { diff: (JSON.parse(proposal.payload) as UpdatePayload).diff }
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
    { decision, expectedRevision }: z.output<typeof ReviewBody>,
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
        if (proposal.state !== "pending" && proposal.state !== target)
          throw new ConflictError("This proposal already has a decision.");
        if (proposal.state === "pending") {
          // The journal can outlive a rolled-back SQLite transaction after a crash.
          const recorded = store.hasAcceptedItemRemoval(subjectId, objectId, proposalId);
          if (recorded && target === "rejected")
            throw new ConflictError("This proposal was already applied.");
          if (!recorded && target === "accepted" && proposal.kind === "update-items")
            store.acceptItemUpdate(
              subjectId,
              objectId,
              (JSON.parse(proposal.payload ?? "{}") as UpdatePayload).patches,
              expectedRevision,
              proposal.turnId,
              proposalId,
            );
          else if (!recorded && target === "accepted")
            store.acceptItemRemoval(
              subjectId,
              objectId,
              itemIds(proposal),
              expectedRevision,
              proposal.turnId,
              proposalId,
            );
          db.prepare("UPDATE item_removal_proposals SET state = ? WHERE id = ?").run(
            target,
            proposalId,
          );
        }
        return target === "accepted"
          ? { status: target, operationId: proposalId }
          : { status: target };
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
