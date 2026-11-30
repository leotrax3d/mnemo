import type { ItemChangeDiff, PendingItemProposal } from "@mnemo/core";
import fs from "node:fs";
import { expect, it } from "vitest";
import { startServer } from "../harness.js";
import { tempDir, waitFor } from "../test-utils.js";

const cards = [
  { id: "mine", front: "Who wrote this?", back: "The agent." },
  { id: "theirs", front: "Who else?", back: "Also the agent." },
];

it("queues agent updates to user-edited items with a diff and applies them only on approval", async () => {
  const dataRoot = tempDir();
  const results = new Map<string, unknown>();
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
              const [id = "", item = ""] = (text.split("\n")[0] ?? "").split(":");
              const result = await host.call("update_items", {
                id,
                items: [{ id: item, back: "Rewritten by the agent." }],
              });
              if (!result.ok) yield { type: "error", message: result.text };
              else results.set(`${id}:${item}`, JSON.parse(result.text));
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
    const session = agents.createSession(subject, { provider: "ollama" }).id;
    const object = store.createObject(
      subject,
      { type: "deck", title: "Authors", cards },
      "agentTurn01",
    );
    // The user rewrites one card. The other card was last changed by object creation.
    store.updateItems(subject, object.id, [{ id: "mine", back: "My own answer." }]);

    const card = (index: number) => {
      const current = store.getObject(subject, object.id);
      return current.type === "deck" ? current.cards[index] : undefined;
    };
    const run = async (text: string) => {
      await agents.send(subject, session, { text });
      await waitFor(() => !agents.getSession(subject, session).session.running);
      return results.get(text);
    };
    const proposals = `/api/subjects/${subject}/objects/${object.id}/proposals`;
    const decide = (proposalId: string, decision: string, expectedRevision: string) =>
      fetch(`${server.url}${proposals}/${proposalId}`, {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ decision, expectedRevision }),
      });

    const applied = await run(`${object.id}:theirs`);
    expect(applied).toMatchObject({ ok: true, id: object.id, count: 2 });
    expect(store.getObject(subject, object.id)).toMatchObject({
      cards: [{ back: "My own answer." }, { back: "Rewritten by the agent." }],
    });

    const pending = (await run(`${object.id}:mine`)) as PendingItemProposal;
    expect(pending).toMatchObject({ ok: true, status: "pending", id: object.id });
    expect(card(0)).toMatchObject({ back: "My own answer." });
    const [listed] = (await (await fetch(server.url + proposals)).json()) as {
      id: string;
      kind: string;
      baseRevision: string;
      diff: ItemChangeDiff[];
    }[];
    expect(listed).toMatchObject({
      id: pending.proposalId,
      kind: "update-items",
      diff: [
        {
          id: "mine",
          before: { back: "My own answer." },
          after: { back: "Rewritten by the agent." },
        },
      ],
    });
    if (!listed) throw new Error("Missing proposal");

    expect((await decide(listed.id, "accept", "a".repeat(64))).status).toBe(409);
    const accepted = await decide(listed.id, "accept", listed.baseRevision);
    expect(accepted.status).toBe(200);
    expect(card(0)).toMatchObject({ back: "Rewritten by the agent." });
    const [last] = store.objectHistory(subject, object.id).operations;
    expect(last).toMatchObject({ id: listed.id, author: "agent" });
    // After approval the agent is the last author, so a further agent edit applies directly.
    expect(await run(`${object.id}:mine`)).toMatchObject({ ok: true, count: 2 });

    // A user edit after the proposal makes the reviewed revision stale.
    store.updateItems(subject, object.id, [{ id: "mine", back: "Mine again." }]);
    const stale = (await run(`${object.id}:mine`)) as PendingItemProposal;
    const [queued] = (await (await fetch(server.url + proposals)).json()) as {
      baseRevision: string;
    }[];
    store.updateItems(subject, object.id, [{ id: "mine", front: "Changed meanwhile" }]);
    if (!queued) throw new Error("Missing proposal");
    expect((await decide(stale.proposalId, "accept", queued.baseRevision)).status).toBe(409);
    expect(card(0)).toMatchObject({ back: "Mine again.", front: "Changed meanwhile" });
  } finally {
    await server.close();
    fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5 });
  }
});
