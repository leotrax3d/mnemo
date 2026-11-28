import {
  itemKey,
  type ConfusionPair,
  type ConfusionReport,
  type ReportConfusionBody,
} from "@mnemo/core";
import { useQuery } from "@tanstack/react-query";
import { useMemo } from "react";
import { api, queryClient } from "@/lib/api";

export const confusionsKey = (ws: string) => ["confusions", ws] as const;

/** Pairs at the threshold for a workspace. */
export function useConfusions(wsId: string | null | undefined) {
  return useQuery({
    queryKey: confusionsKey(wsId ?? ""),
    queryFn: () => api<ConfusionPair[]>("GET", `/workspaces/${wsId}/confusions`),
    enabled: Boolean(wsId),
    staleTime: 60_000,
  });
}

/** item key ("objectId:itemId") → labels of the items it is often confused with. */
export function partnerMap(pairs: readonly ConfusionPair[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  const add = (k: string, label: string) => {
    const list = map.get(k) ?? [];
    if (!list.includes(label)) list.push(label);
    map.set(k, list);
  };
  for (const p of pairs) {
    add(itemKey(p.a), p.b.label);
    add(itemKey(p.b), p.a.label);
  }
  return map;
}

export function usePartners(wsId: string | null | undefined) {
  const { data } = useConfusions(wsId);
  return useMemo(() => partnerMap(data ?? []), [data]);
}

/**
 * Logs a wrong typed answer. Resolves with the server's report (or null when the request
 * failed: confusion logging never interrupts learning).
 */
export async function reportConfusion(
  wsId: string,
  body: ReportConfusionBody,
): Promise<ConfusionReport | null> {
  try {
    const r = await api<ConfusionReport>("POST", `/workspaces/${wsId}/confusions`, body);
    if (r.suggest) void queryClient.invalidateQueries({ queryKey: confusionsKey(wsId) });
    return r;
  } catch {
    return null;
  }
}

/** Chat request for a comparison card of a confused pair. */
export function comparisonRequest(p: ConfusionPair): string {
  return `I keep mixing up "${p.a.label}" (${p.a.answer}) and "${p.b.label}" (${p.b.answer}). Make a comparison flashcard or a short comparison table that makes the difference clear, and add it to this workspace.`;
}
