import { appendSubject, toStableJson, type ChangeEvent } from "@mnemo/core";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createBody, testContext, waitFor } from "../test-utils.js";

describe("external edit detection", () => {
  let ctx: Awaited<ReturnType<typeof testContext>>;
  let events: ChangeEvent[];
  const external = (kind: string) =>
    events.filter((e) => e.origin === "external" && e.kind === kind);

  beforeEach(async () => {
    ctx = await testContext({ watch: { stabilityMs: 50 } });
    events = [];
    ctx.bus.on((e) => {
      if (!e.kind.startsWith("chat.")) events.push(e as ChangeEvent);
    });
  });
  afterEach(() => ctx.cleanup());

  it("picks up an edited, added and deleted object file", async () => {
    const ws = ctx.store.createWorkspace({ name: "Sync" });
    const deck = ctx.store.createObject(ws.id, createBody("deck"));
    const dir = path.join(ctx.store.workspaceDir(ws.id), "objects");
    const file = path.join(dir, `${deck.id}.json`);

    // Edit as another device would.
    fs.writeFileSync(file, toStableJson({ ...deck, title: "Edited elsewhere" }));
    await waitFor(() => external("object.updated").length === 1);
    expect(ctx.store.getObject(ws.id, deck.id).title).toBe("Edited elsewhere");
    expect(ctx.store.search("elsewhere")).toHaveLength(1);

    // New file appears.
    const sheet = {
      ...createBody("sheet"),
      id: "fromSync01",
      createdAt: deck.createdAt,
      updatedAt: deck.updatedAt,
    };
    fs.writeFileSync(path.join(dir, "fromSync01.json"), toStableJson(sheet));
    await waitFor(() => external("object.created").length === 1);
    expect(ctx.store.getObject(ws.id, "fromSync01").type).toBe("sheet");

    // File removed.
    fs.rmSync(file);
    await waitFor(() => external("object.deleted").length === 1);
    expect(ctx.store.listObjects(ws.id).map((o) => o.id)).toEqual(["fromSync01"]);
  });

  it("reports invalid edits and keeps the last good version", async () => {
    const ws = ctx.store.createWorkspace({ name: "Sync" });
    const deck = ctx.store.createObject(ws.id, createBody("deck"));
    const file = path.join(ctx.store.workspaceDir(ws.id), "objects", `${deck.id}.json`);
    fs.writeFileSync(file, toStableJson({ ...deck, cards: [{ id: "x", front: "" }] }));
    await waitFor(() => external("object.invalid").length === 1);
    const ev = external("object.invalid")[0];
    expect(ev).toMatchObject({ objectId: deck.id });
    expect(ev && "error" in ev ? ev.error : "").toContain("cards[0].front");
    expect(ctx.store.getObject(ws.id, deck.id).title).toBe(deck.title);
  });

  it("does not echo its own writes as external changes", async () => {
    const ws = ctx.store.createWorkspace({ name: "Quiet" });
    const deck = ctx.store.createObject(ws.id, createBody("deck"));
    ctx.store.patchObject(ws.id, deck.id, { title: "Renamed" });
    await new Promise((r) => setTimeout(r, 400));
    expect(events.filter((e) => e.origin === "external")).toEqual([]);
  });

  it("detects a subject synced in and removed", async () => {
    const registry = ctx.store.subjects;
    if (!registry) throw new Error("subject registry unavailable");
    const structure = registry.createGroup("Sync");
    const groupId = structure.groups[0]?.id;
    if (!groupId) throw new Error("missing group");
    fs.writeFileSync(
      path.join(ctx.dataRoot, "structure.json"),
      toStableJson(appendSubject(structure, "syncedWs01", groupId)),
    );
    const dir = path.join(ctx.store.workspacesDir, "synced");
    fs.mkdirSync(path.join(dir, "objects"), { recursive: true });
    const deck = {
      ...createBody("deck"),
      id: "syncDeck01",
      createdAt: "2026-11-01T00:00:00Z",
      updatedAt: "2026-11-01T00:00:00Z",
    };
    fs.writeFileSync(path.join(dir, "objects", "syncDeck01.json"), toStableJson(deck));
    const subject = {
      id: "syncedWs01",
      groupId,
      name: "Synced",
      color: "sky",
      icon: "book-open",
      schemaVersion: 2,
      createdAt: "2026-11-01T00:00:00Z",
    };
    fs.writeFileSync(path.join(dir, "subject.json"), toStableJson(subject));
    await waitFor(() => external("workspace.created").length === 1);
    await waitFor(() => ctx.store.listObjects("syncedWs01").length === 1);

    fs.writeFileSync(path.join(dir, "subject.json"), toStableJson({ ...subject, name: "Renamed" }));
    await waitFor(() => external("workspace.updated").length === 1);
    expect(ctx.store.getWorkspace("syncedWs01").name).toBe("Renamed");

    fs.rmSync(dir, { recursive: true, force: true });
    await waitFor(() => external("workspace.deleted").length === 1);
    expect(ctx.store.listWorkspaces()).toEqual([]);
  });
});
