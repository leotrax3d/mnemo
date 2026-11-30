import type { ItemChangeDiff } from "@mnemo/core";
import { api, qk, queryClient } from "./api";

export interface RemovalProposal {
  id: string;
  /** Older servers omit the kind; their proposals are always removals. */
  kind?: "remove-items" | "update-items";
  diff?: ItemChangeDiff[];
  baseRevision: string;
  ids: string[];
  itemCount: number;
}

export type ProposalDecision = "accept" | "reject";

export function removalProposalsQuery(subject: string, object: string) {
  const path =
    "/subjects/" +
    encodeURIComponent(subject) +
    "/objects/" +
    encodeURIComponent(object) +
    "/proposals";
  return {
    path,
    queryKey: ["item-removal-proposals", subject, object] as const,
    queryFn: () => api<RemovalProposal[]>("GET", path),
    retry: false,
    staleTime: 0,
  };
}

export async function decideRemovalProposal(
  subject: string,
  object: string,
  proposal: RemovalProposal,
  decision: ProposalDecision,
) {
  const { path, queryKey } = removalProposalsQuery(subject, object);
  await api("POST", path + "/" + encodeURIComponent(proposal.id), {
    decision,
    expectedRevision: proposal.baseRevision,
  });
  await Promise.all([
    queryClient.invalidateQueries({ queryKey }),
    ...(decision === "accept"
      ? [
          qk.objectHistory(subject, object),
          qk.object(subject, object),
          qk.objects(subject),
          qk.srs(subject, object),
          qk.overview,
        ].map((key) => queryClient.invalidateQueries({ queryKey: key }))
      : []),
  ]);
}
