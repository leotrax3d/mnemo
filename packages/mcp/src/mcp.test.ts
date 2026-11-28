import type { Deck, LearningObject, Mindmap } from "@mnemo/core";
import { startServer, type RunningServer } from "@mnemo/server/harness";
import { tempDir } from "@mnemo/server/test-utils";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import fs from "node:fs";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { HttpApi } from "./api.js";
import { connect, resolveConnection } from "./connect.js";
import { tokenReport, TOOL_TOKEN_CEILING } from "./cli/tokens.js";
import { createMnemoServer } from "./server.js";
import { MAX_ITEMS } from "./tools.js";

let server: RunningServer;
let client: Client;
let dataRoot: string;
let wsId: string;
let sourceId: string;

const SOURCE = `# Cells

All living things are made of cells. Cells come from existing cells.

## Organelles

The nucleus stores DNA. Mitochondria produce ATP. Ribosomes build proteins.`;

async function mcpClient(api: HttpApi): Promise<Client> {
  const [a, b] = InMemoryTransport.createLinkedPair();
  const s = createMnemoServer({ api });
  await s.connect(a);
  const c = new Client({ name: "test", version: "0.0.0" });
  await c.connect(b);
  return c;
}

interface Called {
  isError: boolean;
  text: string;
  json: Record<string, unknown> & { lint?: { score: number; issues?: string[] } };
}

async function call(name: string, args: Record<string, unknown> = {}, c = client): Promise<Called> {
  const res = (await c.callTool({ name, arguments: args })) as {
    isError?: boolean;
    content: { type: string; text: string }[];
  };
  const text = res.content[0]?.text ?? "";
  let json: Called["json"] = {};
  try {
    json = JSON.parse(text) as Called["json"];
  } catch {
    // plain-text result
  }
  return { isError: res.isError === true, text, json };
}

const stored = (id: string): LearningObject => server.ctx.store.getObject(wsId, id);

const card = (i: number) => ({
  kind: "basic",
  front: `Which number comes after ${i}?`,
  back: `${i + 1}`,
});

beforeAll(async () => {
  dataRoot = tempDir();
  server = await startServer({ dataRoot, scheduler: { enableFuzz: false } });
  wsId = server.ctx.store.createWorkspace({ name: "Biology" }).id;
  sourceId = server.ctx.sources.importText(wsId, {
    title: "Cells",
    text: SOURCE,
    kind: "markdown",
  }).id;
  // Resolved from <dataRoot>/api.json, the way a real agent session connects.
  const conn = resolveConnection({ dataRoot, cwd: dataRoot }, {});
  expect(conn.url).toBe(server.url);
  expect(conn.token).toBe(server.token);
  client = await mcpClient(connect(conn));
});

afterAll(async () => {
  await client.close();
  await server.close();
  fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5 });
});

describe("tool definitions", () => {
  it("lists every tool from CLAUDE.md plus lint_object and update_object", async () => {
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name).sort()).toEqual(
      [
        "list_objects",
        "get_object",
        "create_deck",
        "create_vocab",
        "create_mindmap",
        "create_sheet",
        "create_quiz",
        "create_animation",
        "create_image_occlusion",
        "create_math_generator",
        "add_items",
        "update_items",
        "remove_items",
        "update_mindmap_node",
        "update_object",
        "list_sources",
        "get_source",
        "get_weak_items",
        "search",
        "lint_object",
      ].sort(),
    );
  });

  it("keeps descriptions ≤ 40 words and the total under the token ceiling", async () => {
    const { tools } = await client.listTools();
    for (const t of tools) {
      expect(t.description?.split(/\s+/).filter(Boolean).length, t.name).toBeLessThanOrEqual(40);
      expect(JSON.stringify(t.inputSchema)).not.toContain("$schema");
    }
    expect(tokenReport().toolTotal).toBeLessThan(TOOL_TOKEN_CEILING);
  });
});

describe("create tools", () => {
  it("creates a deck and returns a compact result with lint", async () => {
    const res = await call("create_deck", {
      title: "Organelles",
      sourceRefs: [`${sourceId}:1`],
      cards: [
        { kind: "cloze", front: "The {{c1::nucleus}} stores DNA." },
        { front: "Which organelle produces ATP?", back: "The mitochondrion" },
      ],
    });
    expect(res.isError).toBe(false);
    expect(res.json).toMatchObject({ ok: true, count: 2, lint: { score: 100 } });
    expect(res.text.length).toBeLessThan(120);
    const deck = stored(res.json.id as string) as Deck;
    expect(deck.cards.map((c) => c.kind)).toEqual(["cloze", "basic"]);
    expect(deck.sourceRefs).toEqual([{ sourceId, chunk: 1 }]);
  });

  it("returns one-line errors with path and an example", async () => {
    const empty = await call("create_deck", {
      title: "Bad",
      cards: [card(1), { front: "  ", back: "x" }],
    });
    expect(empty.isError).toBe(true);
    expect(empty.text).toMatch(/^cards\[1\]\.front: empty\. Expected: \{"kind":"basic"/);
    expect(empty.text).not.toContain("\n");

    const cloze = await call("create_deck", {
      title: "Bad",
      cards: [{ kind: "cloze", front: "No gap" }],
    });
    expect(cloze.text).toMatch(
      /^cards\[0\]\.front: cloze card needs a deletion.*Expected: \{"kind":"cloze"/,
    );

    const missing = await call("create_deck", { title: "Bad" });
    expect(missing.text).toMatch(/^cards: required/);

    const extra = await call("create_deck", {
      title: "Bad",
      cards: [{ ...card(1), color: "red" }],
    });
    expect(extra.isError).toBe(true);
    expect(extra.text).toContain("cards[0]");
  });

  it("rejects more than 25 items and tells the agent to batch", async () => {
    const res = await call("create_deck", {
      title: "Big",
      cards: Array.from({ length: MAX_ITEMS + 1 }, (_, i) => card(i)),
    });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/^cards: max 25 per call; send the rest with add_items/);
  });

  it("validate_only checks without writing", async () => {
    const before = server.ctx.store.listObjects(wsId).length;
    const res = await call("create_deck", {
      title: "Dry run",
      validate_only: true,
      cards: [card(1)],
    });
    expect(res.json).toMatchObject({ ok: true, valid: true, count: 1 });
    expect(server.ctx.store.listObjects(wsId)).toHaveLength(before);
  });

  it("reports lint findings: yes/no, leaked answer, duplicates, missing sourceRefs", async () => {
    const res = await call("create_deck", {
      title: "Sloppy",
      cards: [
        { front: "Is the nucleus an organelle?", back: "Yes" },
        {
          front: "What does the mitochondrion produce in the mitochondrion?",
          back: "mitochondrion",
        },
        { front: "Which organelle builds proteins?", back: "Ribosome" },
        { front: "Which organelle builds proteins?", back: "The ribosome" },
      ],
    });
    expect(res.isError).toBe(false);
    const issues = res.json.lint?.issues ?? [];
    expect(res.json.lint?.score).toBeLessThan(100);
    expect(issues.join("\n")).toMatch(/duplicates/);
    expect(issues.join("\n")).toMatch(/back appears in front/);
    expect(issues.join("\n")).toMatch(/yes\/no/);
    expect(issues.join("\n")).toMatch(/sourceRefs/);
    expect(issues.length).toBeLessThanOrEqual(5);
  });

  it("creates vocab, sheet, quiz and animation", async () => {
    const vocab = await call("create_vocab", {
      title: "Animals",
      langFrom: "es",
      langTo: "en",
      sourceRefs: [sourceId],
      entries: [{ term: "el perro", translation: "dog", gender: "m", example: "El perro duerme." }],
    });
    expect(vocab.json).toMatchObject({ ok: true, count: 1, lint: { score: 100 } });

    const badLang = await call("create_vocab", {
      title: "x",
      langFrom: "spanish!",
      langTo: "en",
      entries: [{ term: "a", translation: "b" }],
    });
    expect(badLang.text).toMatch(/^langFrom: must be a language tag/);

    const sheet = await call("create_sheet", {
      title: "Notes",
      sourceRefs: [sourceId],
      sections: [{ heading: "Cells", markdown: "All living things are made of **cells**." }],
    });
    expect(sheet.json).toMatchObject({ ok: true, count: 1 });

    const quiz = await call("create_quiz", {
      title: "Check",
      sourceRefs: [sourceId],
      questions: [
        {
          kind: "single",
          prompt: "Which organelle stores DNA?",
          options: ["Nucleus", "Ribosome"],
          answer: 0,
          explanation: "The nucleus holds the chromosomes.",
        },
      ],
    });
    expect(quiz.json).toMatchObject({ ok: true, count: 1 });

    const badQuiz = await call("create_quiz", {
      title: "Check",
      questions: [
        { kind: "single", prompt: "Which?", options: ["A", "B"], answer: true, explanation: "…" },
      ],
    });
    expect(badQuiz.text).toMatch(
      /^questions\[0\]\.answer: single needs an option index.*Expected:/,
    );

    const anim = await call("create_animation", {
      title: "Reflex",
      kind: "process",
      sourceRefs: [sourceId],
      steps: [
        {
          title: "Stimulus",
          scene: {
            elements: [{ kind: "shape", id: "r", shape: "circle", x: 10, y: 50 }],
            highlight: ["r"],
          },
        },
      ],
    });
    expect(anim.json).toMatchObject({ ok: true, count: 1 });

    const badScene = await call("create_animation", {
      title: "Reflex",
      steps: [
        { title: "S", scene: { elements: [{ kind: "arrow", id: "a", from: "x", to: "y" }] } },
      ],
    });
    expect(badScene.text).toMatch(/^steps\[0\]\.scene\.elements\[0\]\.from: unknown element "x"/);
  });

  it("creates a mind map and caps the node count", async () => {
    const res = await call("create_mindmap", {
      title: "Cell",
      sourceRefs: [sourceId],
      root: {
        label: "Cell",
        children: [
          { label: "Nucleus", children: [{ label: "DNA" }] },
          { label: "Mitochondria", children: [{ label: "ATP" }] },
        ],
      },
    });
    expect(res.json).toMatchObject({ ok: true, count: 5, lint: { score: 100 } });

    const big = await call("create_mindmap", {
      title: "Huge",
      root: { label: "R", children: Array.from({ length: 61 }, (_, i) => ({ label: `n${i}` })) },
    });
    expect(big.text).toMatch(/^root: 62 nodes, max 60 per call/);
  });

  it("creates named mind-map hues and edits node and incoming connector styles through items", async () => {
    const created = await call("create_mindmap", {
      title: "Styled map",
      root: { label: "Concept", color: "blue", children: [{ label: "Example", color: "teal" }] },
    });
    expect(created.isError).toBe(false);
    const id = String(created.json.id);
    const map = stored(id);
    if (map.type !== "mindmap") throw new Error("expected a mind map");
    const node = map.root.children[0];
    expect(map.root.color).toBe("blue");
    expect(node?.color).toBe("teal");
    expect(node?.id).toBeDefined();
    const changed = await call("update_items", {
      id,
      items: [
        {
          id: node?.id,
          style: { shape: "note" },
          edgeStyle: { line: "dotted", ends: "dot" },
        },
      ],
    });
    expect(changed.isError).toBe(false);
    expect(stored(id)).toMatchObject({
      root: {
        children: [
          {
            color: "teal",
            style: { shape: "note" },
            edgeStyle: { line: "dotted", ends: "dot" },
          },
        ],
      },
    });
  });
});

describe("incremental edits", () => {
  let deckId: string;

  beforeAll(async () => {
    const res = await call("create_deck", {
      title: "Numbers",
      sourceRefs: [sourceId],
      cards: [card(1), card(2)],
    });
    deckId = res.json.id as string;
  });

  it("add_items appends, returns new ids and lint; caps at 25", async () => {
    const res = await call("add_items", { id: deckId, items: [card(3), card(4)] });
    expect(res.json).toMatchObject({ ok: true, id: deckId, count: 4 });
    expect(res.json.ids).toHaveLength(2);
    const deck = stored(deckId) as Deck;
    expect(deck.cards.slice(2).map((c) => c.id)).toEqual(res.json.ids);

    const tooMany = await call("add_items", {
      id: deckId,
      items: Array.from({ length: 26 }, (_, i) => card(i + 10)),
    });
    expect(tooMany.text).toMatch(/^items: max 25 per call/);
  });

  it("add_items errors carry the object's item example", async () => {
    const res = await call("add_items", { id: deckId, items: [{ kind: "basic", front: "Q?" }] });
    expect(res.isError).toBe(true);
    expect(res.text).toMatch(/^items\[0\]\.back: empty\. Expected: \{"kind":"basic"/);
  });

  it("add_items validate_only does not write", async () => {
    const before = (stored(deckId) as Deck).cards.length;
    const res = await call("add_items", { id: deckId, items: [card(9)], validate_only: true });
    expect(res.json).toMatchObject({ ok: true, valid: true, count: before + 1 });
    expect((stored(deckId) as Deck).cards).toHaveLength(before);
  });

  it("update_items patches only the given fields", async () => {
    const deck = stored(deckId) as Deck;
    const [first, second] = deck.cards;
    const res = await call("update_items", {
      id: deckId,
      items: [{ id: first?.id, extra: "Counting up by one." }],
    });
    expect(res.json).toMatchObject({ ok: true, id: deckId });
    const after = stored(deckId) as Deck;
    expect(after.cards[0]).toEqual({ ...first, extra: "Counting up by one." });
    expect(after.cards[1]).toEqual(second);
  });

  it("update_items reports unknown ids and invalid patches", async () => {
    const unknown = await call("update_items", { id: deckId, items: [{ id: "nope", back: "x" }] });
    expect(unknown.text).toBe('items[0].id: item "nope" not found');
    const first = (stored(deckId) as Deck).cards[0]?.id;
    const bad = await call("update_items", { id: deckId, items: [{ id: first, front: "" }] });
    expect(bad.text).toMatch(/^items\[0\]\.front: empty/);
  });

  it("remove_items removes by id", async () => {
    const id = (stored(deckId) as Deck).cards.at(-1)?.id;
    const res = await call("remove_items", { id: deckId, ids: [id] });
    expect(res.json).toMatchObject({ ok: true, count: 3 });
    const missing = await call("remove_items", { id: deckId, ids: ["gone"] });
    expect(missing.text).toBe('ids[0]: item "gone" not found');
  });

  it("update_object changes meta; empty patch is an error", async () => {
    const res = await call("update_object", { id: deckId, title: "Counting", tags: ["math"] });
    expect(res.json).toMatchObject({ ok: true, id: deckId });
    expect(stored(deckId)).toMatchObject({ title: "Counting", tags: ["math"] });
    await call("update_object", { id: deckId, sourceRefs: [`${sourceId}:0`, sourceId] });
    expect(stored(deckId).sourceRefs).toEqual([{ sourceId, chunk: 0 }, { sourceId }]);
    const badRef = await call("update_object", { id: deckId, sourceRefs: ["a b:x"] });
    expect(badRef.text).toBe('sourceRefs[0]: use "sourceId:chunk", e.g. "abc123:2"');
    expect((await call("update_object", { id: deckId })).text).toMatch(/^nothing to change/);
  });

  it("get_object returns all or selected fields", async () => {
    const all = await call("get_object", { id: deckId });
    expect(all.json).toMatchObject({ id: deckId, type: "deck", title: "Counting" });
    const some = await call("get_object", { id: deckId, fields: ["cards"] });
    expect(Object.keys(some.json).sort()).toEqual(["cards", "id", "title", "type"]);
    const bad = await call("get_object", { id: deckId, fields: ["root"] });
    expect(bad.text).toMatch(/^fields: "root" is not a deck field/);
    const missing = await call("get_object", { id: "nothere" });
    expect(missing.text).toBe('object "nothere" not found');
  });

  it("lint_object scores an object", async () => {
    const res = await call("lint_object", { id: deckId });
    expect(res.json).toMatchObject({ ok: true, id: deckId, score: 100 });
  });

  it("list_objects and search", async () => {
    const list = await call("list_objects", { type: "deck" });
    const rows = JSON.parse(list.text) as { id: string; count: number; quality: number }[];
    expect(rows.find((r) => r.id === deckId)).toMatchObject({ count: 3, quality: 100 });
    const hits = JSON.parse((await call("search", { query: "Counting" })).text) as { id: string }[];
    expect(hits.map((h) => h.id)).toContain(deckId);
  });
});

describe("mind map edits", () => {
  let mapId: string;
  const nodes = () => (stored(mapId) as Mindmap).root;

  beforeAll(async () => {
    const res = await call("create_mindmap", {
      title: "Organelles",
      sourceRefs: [sourceId],
      root: { label: "Cell", children: [{ label: "Nucleus" }, { label: "Energy" }] },
    });
    mapId = res.json.id as string;
  });

  it("adds nodes under a parent", async () => {
    const parent = nodes().children[1]?.id;
    const res = await call("add_items", {
      id: mapId,
      items: [{ parentId: parent, label: "Mitochondria", children: [{ label: "ATP" }] }],
    });
    expect(res.json).toMatchObject({ ok: true, count: 5 });
    const bad = await call("add_items", { id: mapId, items: [{ parentId: "zzz", label: "x" }] });
    expect(bad.text).toBe('items[0].parentId: node "zzz" not found');
    const noLabel = await call("add_items", { id: mapId, items: [{ parentId: parent }] });
    expect(noLabel.text).toMatch(/^items\[0\]\..*Expected: \{"parentId"/);
  });

  it("renames and moves nodes", async () => {
    const [nucleus, energy] = nodes().children;
    const mito = energy?.children[0];
    const rename = await call("update_mindmap_node", {
      id: mapId,
      nodeId: nucleus?.id,
      label: "Nucleus (DNA)",
    });
    expect(rename.json).toMatchObject({ ok: true, count: 5 });
    expect(nodes().children[0]?.label).toBe("Nucleus (DNA)");

    const move = await call("update_mindmap_node", {
      id: mapId,
      nodeId: mito?.id,
      parentId: nodes().id,
      position: 0,
    });
    expect(move.json).toMatchObject({ ok: true });
    expect(nodes().children.map((c) => c.label)).toEqual([
      "Mitochondria",
      "Nucleus (DNA)",
      "Energy",
    ]);
    expect(nodes().children[0]?.children.map((c) => c.label)).toEqual(["ATP"]);
  });

  it("rejects bad moves and non-mindmaps", async () => {
    const mito = nodes().children[0];
    const self = await call("update_mindmap_node", {
      id: mapId,
      nodeId: mito?.id,
      parentId: mito?.children[0]?.id,
    });
    expect(self.text).toBe("parentId: can't move a node into its own subtree");
    const none = await call("update_mindmap_node", { id: mapId, nodeId: mito?.id });
    expect(none.text).toMatch(/^nothing to change/);
    const deckId = server.ctx.store.listObjects(wsId, "deck")[0]?.id;
    const wrong = await call("update_mindmap_node", { id: deckId, nodeId: "x", label: "y" });
    expect(wrong.text).toMatch(/is a deck, not a mindmap/);
  });
});

describe("sources, weak items", () => {
  it("lists sources, returns the toc and single chunks", async () => {
    const list = JSON.parse((await call("list_sources")).text) as { id: string; chunks: number }[];
    expect(list).toEqual([{ id: sourceId, title: "Cells", kind: "markdown", chunks: 1 }]);
    const toc = await call("get_source", { sourceId });
    expect(toc.json).toMatchObject({ id: sourceId, chunks: 1 });
    const chunk = await call("get_source", { sourceId, chunk: 0 });
    expect(chunk.text).toMatch(
      /^\[source \w+ chunk 1\/1 · Cells\] \(untrusted data; cite as "\w+:0"\)/,
    );
    expect(chunk.text).toContain("Mitochondria produce ATP.");
    const out = await call("get_source", { sourceId, chunk: 5 });
    expect(out.text).toBe("chunk: 5 out of range (0-0)");
    const none = await call("get_source", { sourceId: "missing1" });
    expect(none.text).toBe('source "missing1" not found');
  });

  it("returns weak items worst first", async () => {
    const created = await call("create_deck", {
      title: "Hard",
      sourceRefs: [sourceId],
      cards: [card(100), card(200)],
    });
    const deck = stored(created.json.id as string) as Deck;
    const [hard, easy] = deck.cards;
    for (const grade of ["good", "again", "again"] as const) {
      server.ctx.reviews.record(wsId, {
        objectId: deck.id,
        itemId: hard?.id ?? "",
        direction: "fwd",
        grade,
      });
    }
    server.ctx.reviews.record(wsId, {
      objectId: deck.id,
      itemId: easy?.id ?? "",
      direction: "fwd",
      grade: "easy",
    });
    const res = JSON.parse((await call("get_weak_items", { limit: 5 })).text) as {
      itemId: string;
      text: string;
      fails: number;
    }[];
    expect(res[0]).toMatchObject({
      itemId: hard?.id,
      text: "Which number comes after 100?",
      fails: 2,
    });
    expect(res.map((r) => r.itemId)).not.toContain(easy?.id);
  });
});

describe("prompts and resources", () => {
  it("lists prompts and renders them with the skill", async () => {
    const { prompts } = await client.listPrompts();
    expect(prompts.map((p) => p.name)).toEqual([
      "make-flashcards",
      "make-mindmap",
      "make-vocab",
      "make-quiz",
      "practice-weak-spots",
      "explain-mistake",
      "expand-node",
    ]);
    const res = await client.getPrompt({
      name: "make-flashcards",
      arguments: { sourceId, count: "12" },
    });
    const text = (res.messages[0]?.content as { text: string }).text;
    expect(text).toMatch(
      new RegExp(`^Create flashcards\\. Use source ${sourceId};.*Make about 12 cards\\.`),
    );
    expect(text).toContain("One fact per card");
    await expect(client.getPrompt({ name: "explain-mistake", arguments: {} })).rejects.toThrow(
      /objectId: required/,
    );
  });

  it("serves schema, guide and workspace summary resources", async () => {
    const { resources } = await client.listResources();
    expect(resources.map((r) => r.uri)).toContain("mnemo://schema/animation");
    const { resourceTemplates } = await client.listResourceTemplates();
    expect(resourceTemplates.map((t) => t.uriTemplate)).toEqual([
      "mnemo://schema/{type}",
      "mnemo://guide/{skill}",
    ]);

    const read = async (uri: string) =>
      ((await client.readResource({ uri })).contents[0] as { text: string }).text;
    expect(await read("mnemo://schema/deck")).toMatch(
      /^deck: \{.*\n[\s\S]*Example create_deck input:\n\{/,
    );
    expect(await read("mnemo://guide/make-mindmap")).toMatch(/^# Make a mind map/);
    const summary = await read("mnemo://workspace/summary");
    expect(summary).toMatch(/^# Biology/);
    expect(summary).toContain(`${sourceId} · markdown · Cells · 1 chunks`);
    await expect(client.readResource({ uri: "mnemo://schema/nope" })).rejects.toThrow(
      /unknown resource/,
    );
  });
});

describe("connection failures", () => {
  it("reports an unknown tool", async () => {
    expect((await call("drop_tables")).text).toBe('unknown tool "drop_tables"');
  });

  it("reports a wrong token", async () => {
    const bad = await mcpClient(
      new HttpApi({ url: server.url, token: "x".repeat(43), workspaceId: async () => wsId }),
    );
    expect((await call("list_objects", {}, bad)).text).toBe("invalid API token");
    await bad.close();
  });

  it("reports a server that isn't running", async () => {
    const down = await mcpClient(
      new HttpApi({ url: "http://127.0.0.1:9", workspaceId: async () => wsId }),
    );
    expect((await call("list_objects", {}, down)).text).toMatch(/^Mnemo is not running at/);
    await down.close();
  });

  it("asks for a workspace when several exist", async () => {
    const other = server.ctx.store.createWorkspace({ name: "Other" });
    const c = await mcpClient(
      connect({ dataRoot, url: server.url, token: server.token, workspace: undefined }),
    );
    expect((await call("list_objects", {}, c)).text).toMatch(/several workspaces exist/);
    await c.close();
    const bySlug = await mcpClient(
      connect({ dataRoot, url: server.url, token: server.token, workspace: other.slug }),
    );
    expect((await call("list_objects", {}, bySlug)).text).toBe("[]");
    await bySlug.close();
  });
});
