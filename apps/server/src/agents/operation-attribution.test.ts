import fs from "node:fs";
import { expect, it, vi } from "vitest";
import { startServer } from "../harness.js";
import { tempDir, waitFor } from "../test-utils.js";
import { AGENT_TURN_PROOF_HEADER } from "./service.js";

const cards = [{ front: "Why?", back: "For testing." }];

it("credits each internal MCP turn and rejects forged, cross-subject and expired proofs", async () => {
  const dataRoot = tempDir();
  let finish = () => {};
  const hold = new Promise<void>((resolve) => {
    finish = resolve;
  });
  let finishNext = () => {};
  const holdNext = new Promise<void>((resolve) => {
    finishNext = resolve;
  });
  const observed = new Map<string, string>();
  const nativeFetch = fetch;
  const intercept = vi.spyOn(globalThis, "fetch").mockImplementation((url, init) => {
    const proof = new Headers(init?.headers).get(AGENT_TURN_PROOF_HEADER);
    if (proof && typeof init?.body === "string") {
      const { title } = JSON.parse(init.body) as { title: string };
      observed.set(title, proof);
    }
    return nativeFetch(url, init);
  });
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
            async *send(message) {
              for (const suffix of ["first", "second"]) {
                const result = await host.call("create_deck", {
                  title: message.text + " " + suffix,
                  cards,
                });
                if (!result.ok) yield { type: "error", message: result.text };
              }
              await (message.text === "Next" ? holdNext : hold);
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
    const first = agents.createSession(subject, { provider: "ollama" }).id;
    const second = agents.createSession(subject, { provider: "ollama" }).id;
    const [one, two] = await Promise.all([
      agents.send(subject, first, { text: "One" }),
      agents.send(subject, second, { text: "Two" }),
    ]);
    await waitFor(() => store.objects(subject).length === 4);
    for (const object of store.objects(subject)) {
      const turnId = object.title.startsWith("One") ? one.turnId : two.turnId;
      expect(store.objectHistory(subject, object.id).operations).toMatchObject([
        { author: "agent", groupId: turnId, turnId },
      ]);
    }
    const proof = observed.get("One first");
    expect(proof).toBeDefined();

    const create = (ws: string, title: string, turnProof?: string, extra?: object) =>
      nativeFetch(server.url + "/api/workspaces/" + ws + "/objects", {
        method: "POST",
        headers: {
          authorization: "Bearer " + server.token,
          "content-type": "application/json",
          ...(turnProof === undefined ? {} : { [AGENT_TURN_PROOF_HEADER]: turnProof }),
        },
        body: JSON.stringify({ type: "deck", title, cards, ...extra }),
      });
    expect((await create(subject, "Not assigned", first + "." + "A".repeat(43))).status).toBe(403);
    expect((await create(otherSubject, "Wrong subject", proof)).status).toBe(403);
    expect(
      (await create(subject, "Body spoof", undefined, { author: "agent", turnId: one.turnId }))
        .status,
    ).toBe(400);
    const user = await create(subject, "Ordinary bearer");
    expect(user.status).toBe(201);
    const { id } = (await user.json()) as { id: string };
    expect(store.objectHistory(subject, id).operations[0]).toMatchObject({ author: "user" });
    expect(store.objectHistory(subject, id).operations[0]).not.toHaveProperty("turnId");

    finish();
    await waitFor(
      () =>
        !agents.getSession(subject, first).session.running &&
        !agents.getSession(subject, second).session.running,
    );
    expect((await create(subject, "Expired proof", proof)).status).toBe(403);
    const next = await agents.send(subject, first, { text: "Next" });
    await waitFor(() => store.objects(subject).length === 7);
    expect(agents.getSession(subject, first).session.running).toBe(true);
    // Resumed provider sessions can still have queued requests from prior turns.
    expect((await create(subject, "Previous turn in active session", proof)).status).toBe(403);
    for (const object of store.objects(subject).filter((item) => item.title.startsWith("Next"))) {
      expect(store.objectHistory(subject, object.id).operations).toMatchObject([
        { author: "agent", groupId: next.turnId, turnId: next.turnId },
      ]);
    }
    expect(store.objects(subject)).toHaveLength(7);
    expect(store.objects(otherSubject)).toHaveLength(0);
  } finally {
    finish();
    finishNext();
    intercept.mockRestore();
    await server.close();
    fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5 });
  }
});
