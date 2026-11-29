import { IdSchema } from "@mnemo/core";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { parse } from "./http.js";
import type { Store } from "./storage/store.js";

const Params = z.strictObject({ wsId: IdSchema, id: IdSchema });
const ReplayBody = z.strictObject({
  operationId: IdSchema,
  expectedRevision: z.string().regex(/^[0-9a-f]{64}$/),
});

export function registerOperationRoutes(api: FastifyInstance, store: Store): void {
  for (const namespace of ["subjects", "workspaces"]) {
    const base = "/" + namespace + "/:wsId/objects/:id";
    api.get(base + "/history", (req) => {
      const { wsId, id } = parse(Params, req.params);
      return store.objectHistory(wsId, id);
    });
    for (const [action, direction] of [
      ["undo", "backward"],
      ["redo", "forward"],
    ] as const) {
      api.post(base + "/" + action, (req) => {
        const { wsId, id } = parse(Params, req.params);
        const { operationId, expectedRevision } = parse(ReplayBody, req.body);
        return store.replayObjectOperation(wsId, id, operationId, expectedRevision, direction);
      });
    }
  }
}
