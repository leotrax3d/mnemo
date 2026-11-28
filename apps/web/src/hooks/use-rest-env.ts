import type { DueQueue, ItemsResult, LearningObject, UnitState } from "@mnemo/core";
import { isReviewable } from "@mnemo/core";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { toast } from "sonner";
import type { ItemInput, ItemPatch, RendererEnv } from "@/components/renderers/env";
import { useAgentSend } from "@/hooks/use-agent-send";
import { api, qk, queryClient } from "@/lib/api";
import { applyOps, withIds } from "@/lib/item-ops";
import { streamTutor } from "@/lib/tutor";

/**
 * Renderer env backed by the REST API. Item patches apply optimistically with the same core
 * operations the server runs; a failed request rolls back and shows the server's error.
 */
export function useRestEnv(wsId: string, object: LearningObject): RendererEnv {
  const id = object.id;
  const reviewable = isReviewable(object.type);
  const states = useQuery({
    queryKey: qk.srs(wsId, id),
    queryFn: () => api<UnitState[]>("GET", `/workspaces/${wsId}/objects/${id}/srs`),
    enabled: reviewable,
  });
  const { send, ready, target } = useAgentSend(wsId);
  const tutorProvider = target?.provider;
  const tutorModel = target?.model ?? null;

  return useMemo<RendererEnv>(() => {
    const base = `/workspaces/${wsId}/objects/${id}`;
    const key = qk.object(wsId, id);

    async function mutate(
      apply: (o: LearningObject) => LearningObject,
      call: () => Promise<ItemsResult>,
    ): Promise<ItemsResult> {
      const prev = queryClient.getQueryData<LearningObject>(key);
      if (prev) {
        try {
          queryClient.setQueryData(key, apply(prev));
        } catch (e) {
          toast.error((e as Error).message);
          throw e;
        }
      }
      try {
        const res = await call();
        void queryClient.invalidateQueries({ queryKey: qk.objects(wsId) });
        return res;
      } catch (e) {
        if (prev) queryClient.setQueryData(key, prev);
        toast.error((e as Error).message);
        throw e;
      } finally {
        void queryClient.invalidateQueries({ queryKey: key });
      }
    }

    return {
      patch: {
        async add(items: ItemInput[], position?: number) {
          const filled = withIds(items);
          const res = await mutate(
            (o) => applyOps.add(o, filled, position).object,
            () =>
              api<ItemsResult>("POST", `${base}/items`, {
                items: filled,
                ...(position === undefined ? {} : { position }),
              }),
          );
          return res.ids;
        },
        async update(items: ItemPatch[]) {
          await mutate(
            (o) => applyOps.update(o, items).object,
            () => api<ItemsResult>("PATCH", `${base}/items`, { items }),
          );
        },
        async remove(ids: string[]) {
          await mutate(
            (o) => applyOps.remove(o, ids).object,
            () => api<ItemsResult>("POST", `${base}/items/remove`, { ids }),
          );
        },
      },
      async patchObject(fields) {
        const prev = queryClient.getQueryData<LearningObject>(key);
        if (prev) queryClient.setQueryData(key, { ...prev, ...fields });
        try {
          await api("PATCH", base, fields);
        } catch (e) {
          if (prev) queryClient.setQueryData(key, prev);
          toast.error((e as Error).message);
          throw e;
        } finally {
          void queryClient.invalidateQueries({ queryKey: key });
        }
      },
      review: {
        tutor: ready
          ? (input, opts) =>
              streamTutor(
                wsId,
                { objectId: id, ...input, provider: tutorProvider, model: tutorModel },
                opts,
              )
          : null,
        states: states.data,
        async queue() {
          const q = await api<DueQueue>(
            "GET",
            `/workspaces/${wsId}/due?objectId=${id}&limit=500&newLimit=20`,
          );
          return q.items;
        },
        async grade(input) {
          await api("POST", `/workspaces/${wsId}/reviews`, { objectId: id, ...input });
          void queryClient.invalidateQueries({ queryKey: qk.srs(wsId, id) });
        },
      },
      ask: ready ? send : null,
    };
  }, [wsId, id, states.data, ready, send, tutorProvider, tutorModel]);
}
