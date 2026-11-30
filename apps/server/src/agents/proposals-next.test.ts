import type { ItemChangeDiff, PendingItemProposal } from "@mnemo/core";
import fs from "node:fs";
import { afterEach, beforeEach, expect, it } from "vitest";
import { startServer } from "../harness.js";
import { tempDir, waitFor } from "../test-utils.js";

interface Listed {
  id: string;
  kind: string;
  baseRevision: string;
  ids: string[];
  diff?: ItemChangeDiff[];
}

let dataRoot: string;
let server: Awaited<ReturnType<typeof startServer>>;
const results: unknown[] = [];
const prompts: string[] = [];

beforeEach(async () => {
  dataRoot = tempDir();
  results.length = 0;
  prompts.length = 0;
  server = await startServer({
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
              prompts.push(text);
              // The first line is the scripted tool call; a context block may follow.
              const call = JSON.parse(text.split("\n")[0] ?? "{}") as {
                tool: string;
                args: unknown;
              };
              const result = await host.call(call.tool, call.args);
              if (!result.ok) yield { type: "error", message: result.text };
              else results.push(JSON.parse(result.text));
              yield { type: "done" };
            },
            interrupt: () => Promise.resolve(),
            close: () => Promise.resolve(),
          });
        },
      },
    ],
  });
});

afterEach(async () => {
  await server.close();
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5 });
});

function setup() {
  const { agents, store } = server.ctx;
  const subject = store.createWorkspace({ name: "Biology" }).id;
  const session = agents.createSession(subject, { provider: "ollama" }).id;
  const run = async (tool: string, args: unknown) => {
    await agents.send(subject, session, { text: JSON.stringify({ tool, args }) });
    await waitFor(() => !agents.getSession(subject, session).session.running);
    return results.at(-1);
  };
  const base = (object: string) =>
    `${server.url}/api/subjects/${subject}/objects/${object}/proposals`;
  const list = async (object: string) => (await (await fetch(base(object))).json()) as Listed[];
  const decide = (object: string, proposal: Listed, body: Record<string, unknown>) =>
    fetch(`${base(object)}/${proposal.id}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ expectedRevision: proposal.baseRevision, ...body }),
    });
  return { store, subject, run, list, decide };
}

it("queues agent renames and moves of user-authored mind-map nodes with parent labels", async () => {
  const { store, subject, run, list, decide } = setup();
  const map = store.createObject(
    subject,
    {
      type: "mindmap",
      title: "Cell",
      root: {
        id: "root",
        label: "Cell",
        children: [
          {
            id: "resp",
            label: "Respiration",
            children: [{ id: "atp", label: "ATP", children: [] }],
          },
          { id: "chain", label: "Respiratory chain", children: [] },
          { id: "agent", label: "Agent node", children: [] },
        ],
      },
    },
    "agentTurn01",
  );
  store.updateItems(subject, map.id, [{ id: "atp", label: "ATP synthase" }]);

  // A node the agent wrote is edited directly.
  expect(
    await run("update_mindmap_node", { id: map.id, nodeId: "agent", label: "Renamed" }),
  ).toMatchObject({
    ok: true,
  });

  const pending = (await run("update_mindmap_node", {
    id: map.id,
    nodeId: "atp",
    label: "ATP",
    parentId: "chain",
  })) as PendingItemProposal;
  expect(pending).toMatchObject({ ok: true, status: "pending" });
  const [proposal] = await list(map.id);
  expect(proposal).toMatchObject({
    kind: "mindmap-node",
    ids: ["atp"],
    diff: [
      {
        id: "atp",
        before: { label: "ATP synthase", parent: "Respiration" },
        after: { label: "ATP", parent: "Respiratory chain" },
      },
    ],
  });
  if (!proposal) throw new Error("Missing proposal");
  expect((await decide(map.id, proposal, { decision: "accept", itemIds: ["atp"] })).status).toBe(
    200,
  );
  const after = store.getObject(subject, map.id);
  if (after.type !== "mindmap") throw new Error("Not a mind map");
  expect(after.root.children.map((c) => c.id)).toEqual(["resp", "chain", "agent"]);
  expect(after.root.children[1]?.children[0]).toMatchObject({ id: "atp", label: "ATP" });
  expect(after.root.children[2]).toMatchObject({ label: "Renamed" });
});

it("queues large agent additions and accepts a selected subset", async () => {
  const { store, subject, run, list, decide } = setup();
  const deck = store.createObject(
    subject,
    { type: "deck", title: "Big", cards: [{ front: "Seed", back: "Card" }] },
    "agentTurn01",
  );
  const items = Array.from({ length: 11 }, (_, i) => ({ front: `Q${i}`, back: `A${i}` }));
  expect(await run("add_items", { id: deck.id, items: items.slice(0, 3) })).toMatchObject({
    ok: true,
    count: 4,
  });
  expect(await run("add_items", { id: deck.id, items })).toMatchObject({ status: "pending" });
  expect(store.getObject(subject, deck.id)).toMatchObject({ cards: { length: 4 } });

  const [proposal] = await list(deck.id);
  if (!proposal) throw new Error("Missing proposal");
  expect(proposal).toMatchObject({ kind: "add-items", ids: { length: 11 } });
  expect(proposal.diff?.[0]).toMatchObject({ before: {}, after: { front: "Q0", back: "A0" } });
  const picked = proposal.ids.slice(0, 2);
  expect((await decide(deck.id, proposal, { decision: "accept", itemIds: picked })).status).toBe(
    200,
  );
  const cards = store.getObject(subject, deck.id);
  if (cards.type !== "deck") throw new Error("Not a deck");
  expect(cards.cards.slice(4).map((c) => c.id)).toEqual(picked);
});

it("accepts part of an update proposal, keeps stale reviews at 409, and tells the agent", async () => {
  const { store, subject, run, list, decide } = setup();
  const deck = store.createObject(
    subject,
    {
      type: "deck",
      title: "Mine",
      cards: [
        { id: "a", front: "A", back: "a" },
        { id: "b", front: "B", back: "b" },
      ],
    },
    "agentTurn01",
  );
  store.updateItems(subject, deck.id, [
    { id: "a", back: "user a" },
    { id: "b", back: "user b" },
  ]);
  const patch = {
    id: deck.id,
    items: [
      { id: "a", back: "agent a" },
      { id: "b", back: "agent b" },
    ],
  };
  expect(await run("update_items", patch)).toMatchObject({ status: "pending" });
  const [proposal] = await list(deck.id);
  if (!proposal) throw new Error("Missing proposal");

  const bad = await decide(deck.id, proposal, { decision: "accept", itemIds: ["zz"] });
  expect(bad.status).toBe(400);
  expect(
    (
      await decide(
        deck.id,
        { ...proposal, baseRevision: "a".repeat(64) },
        {
          decision: "accept",
          itemIds: ["a"],
        },
      )
    ).status,
  ).toBe(409);
  expect((await decide(deck.id, proposal, { decision: "accept", itemIds: ["a"] })).status).toBe(
    200,
  );
  expect(store.getObject(subject, deck.id)).toMatchObject({
    cards: [{ back: "agent a" }, { back: "user b" }],
  });
  const [last] = store.objectHistory(subject, deck.id).operations;
  expect(last).toMatchObject({ id: proposal.id, author: "agent" });

  // The next turn learns the decision once, in a compact context block.
  await run("lint_object", { id: deck.id });
  const block = prompts.at(-1) ?? "";
  expect(block).toContain("userChanges:");
  expect(block).toContain(
    `user accepted your edit proposal ${proposal.id} on "Mine" (1 of 2 items: a)`,
  );
  expect(block.length).toBeLessThan(1200);
  await run("lint_object", { id: deck.id });
  expect(prompts.at(-1)).not.toContain("userChanges:");

  // Stale: the user edits after the agent proposes.
  expect(
    await run("update_items", { id: deck.id, items: [{ id: "b", back: "agent b2" }] }),
  ).toMatchObject({ status: "pending" });
  const [stale] = await list(deck.id);
  if (!stale) throw new Error("Missing proposal");
  store.updateItems(subject, deck.id, [{ id: "b", front: "Changed" }]);
  expect((await decide(deck.id, stale, { decision: "accept", itemIds: ["b"] })).status).toBe(409);
  expect((await decide(deck.id, stale, { decision: "reject" })).status).toBe(200);
  await run("lint_object", { id: deck.id });
  expect(prompts.at(-1)).toContain(`user rejected your edit proposal ${stale.id}`);
});
