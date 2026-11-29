import type {
  SessionDetail,
  SubjectDto,
  SubjectStructure,
  TranscriptEntry,
  WorkspaceDto,
} from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildApp } from "./app.js";
import { seedDemo } from "./cli/seed.js";
import { createContext, type AppContext } from "./context.js";
import { tempDir, waitFor } from "./test-utils.js";

describe("subject registry API", () => {
  let dataRoot: string;
  let ctx: AppContext | undefined;
  let app: FastifyInstance | undefined;

  async function close(): Promise<void> {
    await app?.close();
    app = undefined;
    await ctx?.close();
    ctx = undefined;
  }

  async function open(subjectLayout?: boolean) {
    const context = await createContext({ dataRoot, subjectLayout, watch: { stabilityMs: 40 } });
    ctx = context;
    const api = buildApp({ ctx: context });
    app = api;
    return { context, api };
  }

  beforeEach(() => {
    dataRoot = tempDir();
  });
  afterEach(async () => {
    vi.restoreAllMocks();
    await close();
    fs.rmSync(dataRoot, { recursive: true, force: true, maxRetries: 5 });
  });

  it("creates a user-defined group tree, moves a subject, and keeps the legacy API usable", async () => {
    const { context, api } = await open();
    const endpoint = "/api/subject-structure";
    expect((await api.inject(endpoint)).json()).toEqual({ schemaVersion: 1, groups: [] });
    expect((await api.inject("/api/subjects")).json()).toEqual([]);
    const noGroup = await api.inject({
      method: "POST",
      url: "/api/subjects",
      payload: { name: "No group" },
    });
    expect(noGroup.statusCode).toBe(400);
    const group = await api.inject({
      method: "POST",
      url: "/api/subject-groups",
      payload: { name: "Sciences" },
    });
    expect(group.statusCode).toBe(201);
    const sciences = group.json<SubjectStructure>().groups[0];
    if (!sciences) throw new Error("group was not created");
    const subgroup = await api.inject({
      method: "POST",
      url: "/api/subject-groups",
      payload: { parentId: sciences.id, name: "Natural sciences" },
    });
    const natural = subgroup.json<SubjectStructure>().groups[0]?.children[0];
    if (!natural || natural.kind !== "group") throw new Error("subgroup was not created");
    const result = await api.inject({
      method: "POST",
      url: "/api/subjects",
      payload: { name: "Biology", groupId: sciences.id, icon: "flask-conical" },
    });
    expect(result.statusCode).toBe(201);
    const subject = result.json<SubjectDto>();
    const file = path.join(context.store.workspaceDir(subject.id), "subject.json");
    expect(subject).toMatchObject({
      name: "Biology",
      groupId: sciences.id,
      icon: "flask-conical",
      slug: "biology",
    });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({
      schemaVersion: 2,
      groupId: sciences.id,
    });
    const move = await api.inject({
      method: "POST",
      url: `${endpoint}/${subject.id}/move`,
      payload: { parentId: natural.id, index: 0 },
    });
    expect(move.statusCode).toBe(200);
    expect(move.json<SubjectStructure>().groups[0]?.children[0]).toMatchObject({
      id: natural.id,
      children: [{ kind: "subject", id: subject.id }],
    });
    expect(JSON.parse(fs.readFileSync(file, "utf8"))).toMatchObject({ groupId: natural.id });
    const cycle = await api.inject({
      method: "POST",
      url: `${endpoint}/${sciences.id}/move`,
      payload: { parentId: natural.id, index: 0 },
    });
    expect(cycle.statusCode).toBe(400);

    const patched = await api.inject({
      method: "PATCH",
      url: `/api/subjects/${subject.id}`,
      payload: { name: "Genetics", icon: "brain" },
    });
    expect(patched.json<SubjectDto>()).toMatchObject({
      name: "Genetics",
      icon: "brain",
      groupId: natural.id,
    });
    const old = await api.inject(`/api/workspaces/${subject.id}`);
    expect(old.json<WorkspaceDto>()).toMatchObject({ id: subject.id, name: "Genetics" });
    expect(old.json()).not.toHaveProperty("groupId");
    const oldCreate = await api.inject({
      method: "POST",
      url: "/api/workspaces",
      payload: { name: "Chemistry" },
    });
    const second = oldCreate.json<WorkspaceDto>();
    expect(context.store.getSubject(second.id)).toMatchObject({
      name: "Chemistry",
      groupId: sciences.id,
    });

    expect(
      (await api.inject({ method: "DELETE", url: `/api/subject-groups/${natural.id}` })).statusCode,
    ).toBe(400);
    expect(
      (await api.inject({ method: "DELETE", url: `/api/subjects/${subject.id}` })).statusCode,
    ).toBe(204);
    expect(
      (await api.inject({ method: "DELETE", url: `/api/subject-groups/${natural.id}` })).statusCode,
    ).toBe(200);
    expect(fs.existsSync(file)).toBe(false);
    expect(fs.readdirSync(path.join(dataRoot, ".trash"))).toHaveLength(1);
    expect((await api.inject("/api/subjects")).json<SubjectDto[]>()).toMatchObject([
      { id: second.id },
    ]);
  });

  it("starts on legacy demo data with the same objects, assets, review state and IDs", async () => {
    const { context: legacy } = await open(false);
    const old = seedDemo(legacy);
    const objects = legacy.store.objects(old.id);
    const folder = legacy.store.workspaceDir(old.id);
    const assetNames = fs.readdirSync(path.join(folder, "assets"));
    const chatId = "legacy-chat";
    const at = "2026-11-27T09:00:00Z";
    legacy.sessions.upsert({
      id: chatId,
      workspaceId: old.id,
      provider: "ollama",
      model: null,
      title: "Biology study plan",
      resumeId: null,
      createdAt: at,
      updatedAt: at,
    });
    const transcript: TranscriptEntry = {
      kind: "user",
      id: "legacy-message",
      at,
      text: "Quiz me on cells.",
    };
    fs.mkdirSync(path.join(folder, "chats"), { recursive: true });
    fs.writeFileSync(
      path.join(folder, "chats", `${chatId}.jsonl`),
      JSON.stringify(transcript) + "\n",
    );
    const examples = legacy.db.prepare("SELECT COUNT(*) FROM review_log").pluck().get();
    expect(Number(examples)).toBeGreaterThan(0);
    await close();

    const { context: migrated, api } = await open();
    expect(migrated.store.getSubject(old.id)).toMatchObject({
      id: old.id,
      slug: old.slug,
      groupId: expect.any(String),
    });
    expect(migrated.store.objects(old.id)).toEqual(objects);
    const nextFolder = migrated.store.workspaceDir(old.id);
    expect(fs.existsSync(folder)).toBe(false);
    expect(nextFolder).toBe(path.join(dataRoot, "subjects", old.slug));
    expect(fs.readdirSync(path.join(nextFolder, "assets"))).toEqual(assetNames);
    expect(migrated.db.prepare("SELECT COUNT(*) FROM review_log").pluck().get()).toBe(examples);
    const snapshots = (await migrated.backups.list()).filter(
      ({ reason }) => reason === "before-migration",
    );
    expect(snapshots).toHaveLength(1);
    const snapshot = snapshots[0];
    if (!snapshot) throw new Error("missing pre-migration backup");
    const restoreParent = tempDir();
    try {
      const destination = await migrated.backups.restore(
        snapshot.id,
        path.join(restoreParent, "restored"),
      );
      const restored = await createContext({
        dataRoot: destination,
        subjectLayout: false,
        watch: false,
      });
      try {
        expect(restored.store.workspaceDir(old.id)).toBe(
          path.join(destination, "workspaces", old.slug),
        );
        expect(restored.store.objects(old.id)).toEqual(objects);
        expect(restored.agents.getSession(old.id, chatId).entries).toEqual([transcript]);
      } finally {
        await restored.close();
      }
    } finally {
      fs.rmSync(restoreParent, { recursive: true, force: true, maxRetries: 5 });
    }
    expect((await api.inject(`/api/workspaces/${old.id}/objects`)).statusCode).toBe(200);
    expect(
      (await api.inject(`/api/workspaces/${old.id}/sessions/${chatId}`)).json<SessionDetail>(),
    ).toMatchObject({ session: { id: chatId, workspaceId: old.id }, entries: [transcript] });

    await close();
    const { context: restarted } = await open();
    expect(restarted.store.getSubject(old.id).id).toBe(old.id);
    expect(
      (await restarted.backups.list()).filter(({ reason }) => reason === "before-migration"),
    ).toHaveLength(1);
    await expect(createContext({ dataRoot, subjectLayout: false, watch: false })).rejects.toThrow(
      "already uses subject storage",
    );
  });

  it("recovers a subject move interrupted between updating metadata and publishing the tree", async () => {
    const { context } = await open();
    const registry = context.store.subjects;
    if (!registry) throw new Error("registry unavailable");
    const ws = context.store.createWorkspace({ name: "Physik" });
    const oldGroup = context.store.getSubject(ws.id).groupId;
    const target = registry.createGroup("Sciences").groups.find(({ id }) => id !== oldGroup);
    if (!target) throw new Error("target group unavailable");
    const tree = path.join(dataRoot, "structure.json");
    const rename = fs.renameSync;
    const spy = vi.spyOn(fs, "renameSync").mockImplementation((source, destination) => {
      if (String(destination) === tree) throw new Error("interrupted before tree publish");
      rename(source, destination);
    });
    expect(() => context.store.moveSubjectEntry(ws.id, target.id, 0)).toThrow(
      /interrupted before tree publish/,
    );
    spy.mockRestore();
    expect(fs.existsSync(path.join(dataRoot, ".subject-operation.json"))).toBe(true);
    expect(registry.structure().groups[0]?.children).toEqual([{ kind: "subject", id: ws.id }]);
    await close();

    const { context: next } = await open();
    expect(next.store.getSubject(ws.id).groupId).toBe(target.id);
    expect(
      next.store.subjects?.structure().groups.find(({ id }) => id === target.id)?.children,
    ).toEqual([{ kind: "subject", id: ws.id }]);
    expect(fs.existsSync(path.join(dataRoot, ".subject-operation.json"))).toBe(false);
  });

  it("uses subject metadata when a synced subject is renamed externally", async () => {
    const { context } = await open();
    const ws = context.store.createWorkspace({ name: "Chemistry" });
    const file = path.join(context.store.workspaceDir(ws.id), "subject.json");
    const raw = JSON.parse(fs.readFileSync(file, "utf8"));
    fs.writeFileSync(file, JSON.stringify({ ...raw, name: "Organic chemistry" }));
    await waitFor(() => context.store.getWorkspace(ws.id).name === "Organic chemistry");
    expect(context.store.getSubject(ws.id).name).toBe("Organic chemistry");
  });
});
