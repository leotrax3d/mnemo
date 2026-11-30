import type { PendingItemRemoval } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { expect, it } from "vitest";
import { startServer } from "../harness.js";
import { tempDir, waitFor } from "../test-utils.js";

const cards = [
  { id: "keep", front: "What stays?", back: "This card." },
  { id: "remove", front: "What goes?", back: "This card." },
];

it("requires human review for a trusted removal, checks scope and revision, and journals approval", async () => {
  const dataRoot = tempDir();
  const pending = new Map<string, PendingItemRemoval>();
  const server = await startServer({
    dataRoot,
    providers: ({ tools }) => [
      {
        id: "ollama",
        capabilities: { vision: false, tools: true, resume: false },
        detect: () => Promise.resolve({ available: true, version: "fixture" }),
        startSession(opts) {
          const host = tools(opts.workspaceDir);
          return Promise.resolve({
            id: opts.sessionId,
            resumeId: undefined,
            async *send({ text }) {
              // Later turns carry a context block after the first line.
              const id = text.split("\n")[0] ?? "";
              const result = await host.call("remove_items", { id, ids: ["remove"] });
              if (!result.ok) yield { type: "error", message: result.text };
              else pending.set(id, JSON.parse(result.text) as PendingItemRemoval);
              yield { type: "done" };
            },
            interrupt: () => Promise.resolve(),
            close: () => Promise.resolve(),
          });
        },
      },
    ],
  });
  try {
    const { agents, store } = server.ctx;
    const subject = store.createWorkspace({ name: "Biology" }).id;
    const otherSubject = store.createWorkspace({ name: "Math" }).id;
    const session = agents.createSession(subject, { provider: "ollama" }).id;
    const create = (id: string) =>
      store.createObject(subject, { id, type: "deck", title: id, cards });
    const proposalPath = (ws: string, id: string) => `/api/subjects/${ws}/objects/${id}/proposals`;
    const request = (url: string, init?: RequestInit) => fetch(server.url + url, init);
    const post = (url: string, body: unknown, headers?: Record<string, string>) =>
      request(url, {
        method: "POST",
        headers: { "content-type": "application/json", ...headers },
        body: JSON.stringify(body),
      });
    const decide = (
      url: string,
      decision: "accept" | "reject",
      expectedRevision: string,
      headers?: Record<string, string>,
    ) => post(url, { decision, expectedRevision }, headers);
    const propose = async (id: string) => {
      const { turnId } = await agents.send(subject, session, { text: id });
      await waitFor(() => !agents.getSession(subject, session).session.running);
      const proposal = pending.get(id);
      expect(proposal).toMatchObject({ ok: true, status: "pending", id });
      expect(proposal).not.toHaveProperty("count");
      if (!proposal) throw new Error("Missing pending tool result");
      return { turnId, proposalId: proposal.proposalId };
    };

    agents.settings.updateFlags({ autoApprove: true });
    const initial = create("reviewed");
    const before = store.objectHistory(subject, initial.id);
    const { turnId, proposalId } = await propose(initial.id);
    const listing = await request(proposalPath(subject, initial.id));
    expect(listing.status).toBe(200);
    expect(await listing.json()).toMatchObject([
      {
        id: proposalId,
        status: "pending",
        baseRevision: before.revision,
        ids: ["remove"],
        itemCount: 1,
      },
    ]);
    expect(store.getObject(subject, initial.id)).toEqual(initial);
    expect(store.objectHistory(subject, initial.id)).toEqual(before);
    const reviewUrl = proposalPath(subject, initial.id) + "/" + proposalId;
    expect(
      (
        await decide(
          proposalPath(otherSubject, initial.id) + "/" + proposalId,
          "accept",
          before.revision,
        )
      ).status,
    ).toBe(404);
    expect(
      (await decide(proposalPath(subject, "wrong") + "/" + proposalId, "accept", before.revision))
        .status,
    ).toBe(404);
    expect((await decide(reviewUrl, "accept", "a".repeat(64))).status).toBe(409);
    expect(
      (
        await decide(reviewUrl, "accept", before.revision, {
          authorization: "Bearer " + server.token,
        })
      ).status,
    ).toBe(403);
    expect(
      (await decide(reviewUrl, "accept", before.revision, { origin: "https://example.org" }))
        .status,
    ).toBe(403);

    const accepted = await decide(reviewUrl, "accept", before.revision);
    expect(accepted.status).toBe(200);
    const acceptedBody = await accepted.json();
    expect(acceptedBody).toEqual({ status: "accepted", operationId: proposalId });
    const after = store.objectHistory(subject, initial.id);
    expect(after.operations[0]).toMatchObject({ id: proposalId, author: "agent", turnId });
    expect(store.getObject(subject, initial.id)).toMatchObject({ cards: [cards[0]] });
    expect(await (await decide(reviewUrl, "accept", before.revision)).json()).toEqual(acceptedBody);
    expect(store.objectHistory(subject, initial.id)).toEqual(after);
    expect((await decide(reviewUrl, "reject", before.revision)).status).toBe(409);
    // Simulate a crash after the journal write and before the review transaction committed.
    server.ctx.db
      .prepare("UPDATE item_removal_proposals SET state = 'pending' WHERE id = ?")
      .run(proposalId);
    expect((await decide(reviewUrl, "reject", before.revision)).status).toBe(409);
    expect(await (await decide(reviewUrl, "accept", before.revision)).json()).toEqual(acceptedBody);
    expect(store.objectHistory(subject, initial.id)).toEqual(after);
    const undone = await post(`/api/subjects/${subject}/objects/${initial.id}/undo`, {
      operationId: proposalId,
      expectedRevision: after.revision,
    });
    expect(undone.status).toBe(200);
    expect(store.getObject(subject, initial.id)).toEqual(initial);
    expect(await (await request(proposalPath(subject, initial.id))).json()).toEqual([]);

    const changed = create("changed");
    const stale = await propose(changed.id);
    const old = store.objectHistory(subject, changed.id).revision;
    const objectPath = path.join(store.workspaceDir(subject), "objects", changed.id + ".json");
    const doc = JSON.parse(fs.readFileSync(objectPath, "utf8"));
    fs.writeFileSync(objectPath, JSON.stringify({ ...doc, externalField: "new change" }));
    const staleUrl = proposalPath(subject, changed.id) + "/" + stale.proposalId;
    expect((await decide(staleUrl, "accept", old)).status).toBe(409);
    expect(await (await decide(staleUrl, "reject", old)).json()).toEqual({ status: "rejected" });
    expect(store.getObject(subject, changed.id)).toEqual(changed);
    expect(store.objectHistory(subject, changed.id).operations).toHaveLength(1);

    const direct = create("direct");
    const result = await post(`/api/workspaces/${subject}/objects/${direct.id}/items/remove`, {
      ids: ["remove"],
    });
    expect(result.status).toBe(200);
    expect(await result.json()).toEqual({ ok: true, id: direct.id, count: 1, ids: ["remove"] });
  } finally {
    await server.close();
    fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5 });
  }
});
