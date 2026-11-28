import { CreateWorkspaceBody, IdSchema, SubjectIconSchema, UpdateWorkspaceBody } from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { syncAgentFiles } from "./agent-files.js";
import { parse } from "./http.js";
import type { Store } from "./storage/store.js";

const Params = z.strictObject({ id: IdSchema });
const CreateSubject = CreateWorkspaceBody.extend({
  groupId: IdSchema,
  icon: SubjectIconSchema.optional(),
});
const UpdateSubject = UpdateWorkspaceBody.extend({ icon: SubjectIconSchema.optional() });
const Name = z.object({ name: z.string().trim().min(1).max(80) });
const CreateGroup = Name.extend({ parentId: IdSchema.optional() }).strict();
const Move = z.strictObject({ parentId: IdSchema.nullable(), index: z.number().int().min(0) });

export function registerSubjectRoutes(api: FastifyInstance, store: Store): void {
  const registry = store.subjects;
  api.get("/subject-structure", (_req, reply) => reply.send(registry?.structure() ?? null));
  if (!registry) return;

  api.post("/subject-groups", (req, reply) => {
    const { name, parentId } = parse(CreateGroup, req.body);
    return reply.status(201).send(registry.createGroup(name, parentId));
  });
  api.patch("/subject-groups/:id", (req) => {
    const { id } = parse(Params, req.params);
    const { name } = parse(Name.strict(), req.body);
    return registry.renameGroup(id, name);
  });
  api.delete("/subject-groups/:id", (req) => registry.deleteGroup(parse(Params, req.params).id));
  api.post("/subject-structure/:id/move", (req) => {
    const { id } = parse(Params, req.params);
    const { parentId, index } = parse(Move, req.body);
    return store.moveSubjectEntry(id, parentId, index);
  });

  api.get("/subjects", () => store.listSubjects());
  api.get("/subjects/:id", (req) => store.getSubject(parse(Params, req.params).id));
  api.post("/subjects", (req, reply) => {
    const created = store.createWorkspace(parse(CreateSubject, req.body));
    syncAgentFiles(store.workspaceDir(created.id), (err) => req.log.warn({ err }, "agent files"));
    return reply.status(201).send(store.getSubject(created.id));
  });
  api.patch("/subjects/:id", (req) => {
    const { id } = parse(Params, req.params);
    store.updateWorkspace(id, parse(UpdateSubject, req.body));
    return store.getSubject(id);
  });
  api.delete("/subjects/:id", (req, reply) => {
    store.deleteWorkspace(parse(Params, req.params).id);
    return reply.status(204).send();
  });
}
