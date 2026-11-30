import type { ItemChangeDiff } from "@mnemo/core";
import { api, qk, queryClient } from "./api";

export interface RemovalProposal {
  id: string;
  /** Older servers omit the kind; their proposals are always removals. */
  kind?: "remove-items" | "update-items" | "add-items" | "mindmap-node";
  diff?: ItemChangeDiff[];
  baseRevision: string;
  ids: string[];
  itemCount: number;
}

export type ProposalDecision = "accept" | "reject";

/** Proposals whose items the user can accept one by one. */
export function canPickItems(proposal: RemovalProposal): boolean {
  return (
    (proposal.kind === "update-items" || proposal.kind === "add-items") &&
    (proposal.diff?.length ?? 0) > 1
  );
}

/** The ids to send: undefined when everything is picked, so the server applies the whole change. */
export function pickedItemIds(
  proposal: RemovalProposal,
  unpicked: ReadonlySet<string> | undefined,
): string[] | undefined {
  if (!unpicked?.size || !canPickItems(proposal)) return undefined;
  return (proposal.diff ?? []).map((change) => change.id).filter((id) => !unpicked.has(id));
}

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
  /** Accept only these items (update and addition proposals). Omit to accept all. */
  itemIds?: readonly string[],
) {
  const { path, queryKey } = removalProposalsQuery(subject, object);
  await api("POST", path + "/" + encodeURIComponent(proposal.id), {
    decision,
    expectedRevision: proposal.baseRevision,
    ...(itemIds ? { itemIds } : {}),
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
