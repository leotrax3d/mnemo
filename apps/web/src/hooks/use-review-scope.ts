import type {
  DueQueue,
  GlobalDueQueue,
  LearningObject,
  QueueItem,
  StatsOverview,
} from "@mnemo/core";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { toUnits, type ReviewSource } from "@/components/renderers/review/review-source";
import { useChatTarget } from "@/hooks/use-chat-target";
import { api, qk, queryClient } from "@/lib/api";
import { streamTutor } from "@/lib/tutor";

/** Stats page data across all workspaces; refreshed by `review.recorded` and object events. */
export function useOverview() {
  return useQuery({
    queryKey: qk.overview,
    queryFn: () => api<StatsOverview>("GET", "/stats/overview"),
    staleTime: 10_000,
  });
}

/** Mixed session scope: every workspace (null) or one workspace. */
export type ReviewScope = string | null;

/** Fetches the due queue of a scope, tagged with each item's workspace. */
export async function loadScopeQueue(scope: ReviewScope): Promise<QueueItem[]> {
  if (scope === null) {
    return (await api<GlobalDueQueue>("GET", "/due?limit=500&newLimit=20")).items;
  }
  const q = await api<DueQueue>("GET", `/workspaces/${scope}/due?limit=500&newLimit=20`);
  return q.items.map((i) => ({ ...i, workspaceId: scope }));
}

/**
 * Review source over decks and vocab of one or all workspaces. Objects are fetched once per
 * session through the query cache; items whose object is gone are dropped.
 */
export function useScopeSource(scope: ReviewScope): ReviewSource {
  const target = useChatTarget(undefined);
  const ready = Boolean(target?.status?.available);
  const provider = target?.provider;
  const model = target?.model ?? null;

  return useMemo<ReviewSource>(
    () => ({
      async load() {
        const items = await loadScopeQueue(scope);
        const keys = [...new Set(items.map((i) => `${i.workspaceId}/${i.objectId}`))];
        const objects = new Map<string, LearningObject>();
        await Promise.all(
          keys.map(async (k) => {
            const [ws = "", id = ""] = k.split("/");
            try {
              const o = await queryClient.fetchQuery({
                queryKey: qk.object(ws, id),
                queryFn: () => api<LearningObject>("GET", `/workspaces/${ws}/objects/${id}`),
              });
              objects.set(k, o);
            } catch {
              // deleted meanwhile: its items are skipped
            }
          }),
        );
        return toUnits(items, (i) => objects.get(`${i.workspaceId ?? ""}/${i.objectId}`));
      },
      async grade(unit, input) {
        const ws = unit.workspaceId ?? scope;
        if (!ws) throw new Error("workspace unknown");
        await api("POST", `/workspaces/${ws}/reviews`, {
          objectId: unit.objectId,
          itemId: unit.itemId,
          direction: unit.direction,
          ...input,
        });
        void queryClient.invalidateQueries({ queryKey: qk.srs(ws, unit.objectId) });
      },
      tutor: ready
        ? (unit, answer, opts) =>
            streamTutor(
              unit.workspaceId ?? scope ?? "",
              {
                objectId: unit.objectId,
                itemId: unit.itemId,
                direction: unit.direction,
                answer,
                provider,
                model,
              },
              opts,
            )
        : null,
    }),
    [scope, ready, provider, model],
  );
}
