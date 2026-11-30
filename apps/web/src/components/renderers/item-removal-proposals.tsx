import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { ApiError, queryClient, qk } from "@/lib/api";
import {
  decideRemovalProposal,
  removalProposalsQuery,
  type ProposalDecision,
  type RemovalProposal,
} from "@/lib/item-removal-proposals";

interface Selection {
  proposal: RemovalProposal;
  decision: ProposalDecision;
}

export function ItemRemovalProposals({
  subject,
  object,
  revision,
  waiting,
}: {
  subject: string;
  object: string;
  revision: string | undefined;
  waiting: boolean;
}) {
  const query = useQuery(removalProposalsQuery(subject, object));
  const [selection, setSelection] = useState<Selection>();
  const decision = useMutation({
    mutationFn: ({ proposal, decision }: Selection) =>
      decideRemovalProposal(subject, object, proposal, decision),
    onSuccess: () => setSelection(undefined),
    onError: (error) => {
      if (error instanceof ApiError && (error.status === 409 || error.status === 404)) {
        setSelection(undefined);
        void query.refetch();
        void queryClient.invalidateQueries({ queryKey: qk.objectHistory(subject, object) });
      }
    },
  });
  const busy = waiting || query.isFetching || decision.isPending;
  const hasSelection = query.data?.some((proposal) => proposal.id === selection?.proposal.id);
  return (
    <section className="grid gap-2 rounded-lg border p-3">
      <h3 className="text-sm font-semibold">{t("proposals.title")}</h3>
      {query.isPending && (
        <p role="status" className="text-sm text-muted-foreground">
          {t("proposals.loading")}
        </p>
      )}
      {query.error && (
        <div className="grid justify-items-start gap-2">
          <p role="alert" className="text-sm text-destructive">
            {query.error.message}
          </p>
          <Button variant="outline" className="min-h-11" onClick={() => void query.refetch()}>
            {t("common.retry")}
          </Button>
        </div>
      )}
      {decision.error && (
        <p role="alert" className="text-sm text-destructive">
          {decision.error.message}
        </p>
      )}
      {query.data?.length === 0 && (
        <p className="text-sm text-muted-foreground">{t("proposals.empty")}</p>
      )}
      {query.data?.length ? (
        <ul className="grid gap-3 divide-y">
          {query.data.map((proposal) => {
            const selected = selection?.proposal.id === proposal.id ? selection : undefined;
            const stale = revision !== undefined && revision !== proposal.baseRevision;
            const canAccept = revision === proposal.baseRevision;
            return (
              <li key={proposal.id} className="grid gap-2 pb-3 last:pb-0">
                <p className="text-sm font-medium">
                  {t(proposal.itemCount === 1 ? "proposals.oneItem" : "proposals.items", {
                    count: proposal.itemCount,
                  })}
                </p>
                <p className="text-xs text-muted-foreground">{t("proposals.selectors")}</p>
                <ul className="flex flex-wrap gap-1">
                  {proposal.ids.map((id, index) => (
                    <li
                      key={index}
                      className="max-w-full rounded bg-muted px-1.5 py-0.5 font-mono text-xs break-all"
                    >
                      {id}
                    </li>
                  ))}
                </ul>
                {stale && <p className="text-sm text-muted-foreground">{t("proposals.stale")}</p>}
                {selected ? (
                  <>
                    <p role="status" className="text-sm">
                      {t(
                        selected.decision === "accept"
                          ? "proposals.confirmRemoval"
                          : "proposals.confirmRejection",
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        className="min-h-11"
                        variant={selected.decision === "accept" ? "destructive" : "default"}
                        disabled={
                          busy || query.isError || (selected.decision === "accept" && !canAccept)
                        }
                        onClick={() => decision.mutate(selected)}
                      >
                        {t(
                          selected.decision === "accept"
                            ? "proposals.confirmAccept"
                            : "proposals.confirmReject",
                        )}
                      </Button>
                      <Button
                        className="min-h-11"
                        variant="outline"
                        disabled={decision.isPending}
                        onClick={() => setSelection(undefined)}
                      >
                        {t("common.cancel")}
                      </Button>
                    </div>
                  </>
                ) : (
                  <div className="flex flex-wrap gap-2">
                    {(["accept", "reject"] as const).map((choice) => (
                      <Button
                        key={choice}
                        className="min-h-11"
                        variant="outline"
                        disabled={
                          busy ||
                          query.isError ||
                          hasSelection ||
                          (choice === "accept" && !canAccept)
                        }
                        onClick={() => {
                          decision.reset();
                          setSelection({ proposal, decision: choice });
                        }}
                      >
                        {t(choice === "accept" ? "proposals.accept" : "proposals.reject")}
                      </Button>
                    ))}
                  </div>
                )}
              </li>
            );
          })}
        </ul>
      ) : null}
    </section>
  );
}
