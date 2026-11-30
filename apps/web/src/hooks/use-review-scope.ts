import type {
  DailyMixResponse,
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
import { t } from "@/i18n";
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

/** One daily-mix plan per session: plugin steps and the core runner share the same plan. */
export const dailyMixQuery = (scope: string, durationSeconds: number) => ({
  queryKey: ["daily-mix", scope, durationSeconds] as const,
  queryFn: () =>
    api<DailyMixResponse>("GET", `/subjects/${scope}/daily-mix?durationSeconds=${durationSeconds}`),
  staleTime: Infinity,
});

async function loadDailyMix(scope: string, durationSeconds: number): Promise<QueueItem[]> {
  const plan = await queryClient.fetchQuery(dailyMixQuery(scope, durationSeconds));
  // Plugin steps run through their plugin's review route before the core runner.
  return plan.steps.flatMap((step) =>
    step.kind !== "review" || step.plugin || !step.direction
      ? []
      : [
          {
            objectId: step.objectId,
            itemId: step.itemId,
            direction: step.direction,
            due: step.due,
            workspaceId: scope,
            isNew: false,
          },
        ],
  );
}

/**
 * Review source over decks and vocab of one or all workspaces. Objects are fetched once per
 * session through the query cache; items whose object is gone are dropped.
 */
export function useScopeSource(scope: ReviewScope, durationSeconds?: number): ReviewSource {
  const target = useChatTarget(undefined);
  const ready = Boolean(target?.status?.available);
  const provider = target?.provider;
  const model = target?.model ?? null;
  const dailyMix = scope !== null && durationSeconds !== undefined;

  return useMemo<ReviewSource>(
    () => ({
      async load() {
        const items = dailyMix
          ? await loadDailyMix(scope, durationSeconds)
          : await loadScopeQueue(scope);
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
            } catch (error) {
              if (dailyMix) throw error;
              // deleted meanwhile: its items are skipped
            }
          }),
        );
        const units = toUnits(items, (i) => objects.get(`${i.workspaceId ?? ""}/${i.objectId}`));
        if (dailyMix && units.length !== items.length) throw new Error(t("review.mixChanged"));
        return units;
      },
      ...(dailyMix ? { repeatMisses: false } : {}),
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
    [scope, durationSeconds, dailyMix, ready, provider, model],
  );
}
