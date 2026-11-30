import { useMutation, useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { t } from "@/i18n";
import type { ItemChangeDiff } from "@mnemo/core";
import { ApiError, queryClient, qk } from "@/lib/api";
import {
  canPickItems,
  decideRemovalProposal,
  pickedItemIds,
  removalProposalsQuery,
  type ProposalDecision,
  type RemovalProposal,
} from "@/lib/item-removal-proposals";

function show(value: unknown): string {
  if (value === undefined) return t("proposals.unset");
  return typeof value === "string" ? value : JSON.stringify(value);
}

/** Field-level before/after for one item, so the user verifies exactly what changes. */
function ItemDiff({
  change,
  picked,
  onPick,
}: {
  change: ItemChangeDiff;
  /** Set when the user can include or leave out this item. */
  picked?: boolean;
  onPick?: (picked: boolean) => void;
}) {
  const fields = [...new Set([...Object.keys(change.before), ...Object.keys(change.after)])];
  return (
    <li className="grid gap-1 rounded-md border p-2 text-sm">
      {onPick ? (
        <label className="flex min-h-11 items-center gap-2 sm:min-h-0">
          <Checkbox
            checked={picked}
            onCheckedChange={(value) => onPick(value === true)}
            aria-label={t("proposals.include", { id: change.id })}
          />
          <span className="font-mono text-xs break-all text-muted-foreground">{change.id}</span>
        </label>
      ) : (
        <span className="font-mono text-xs break-all text-muted-foreground">{change.id}</span>
      )}
      <dl className="grid gap-1">
        {fields.map((field) => (
          <div key={field} className="grid min-w-0 gap-1 sm:grid-cols-[6rem_1fr_1fr]">
            <dt className="font-medium">{field}</dt>
            <dd className="min-w-0 rounded bg-muted px-1.5 break-words line-through decoration-muted-foreground/60">
              <span className="sr-only">{t("proposals.before")}: </span>
              {show(change.before[field])}
            </dd>
            <dd className="min-w-0 rounded border px-1.5 break-words">
              <span className="sr-only">{t("proposals.after")}: </span>
              {show(change.after[field])}
            </dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

interface Selection {
  proposal: RemovalProposal;
  decision: ProposalDecision;
  itemIds?: string[] | undefined;
}

function heading(proposal: RemovalProposal): string {
  const count = { count: proposal.itemCount };
  const one = proposal.itemCount === 1;
  switch (proposal.kind) {
    case "update-items":
      return t(one ? "proposals.oneUpdate" : "proposals.updates", count);
    case "add-items":
      return t(one ? "proposals.oneAddition" : "proposals.additions", count);
    case "mindmap-node":
      return t("proposals.nodeEdit");
    default:
      return t(one ? "proposals.oneItem" : "proposals.items", count);
  }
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
  // Items the user left out, per proposal. Everything is included by default.
  const [unpicked, setUnpicked] = useState<Record<string, ReadonlySet<string>>>({});
  const pick = (proposal: string, item: string, include: boolean) =>
    setUnpicked((current) => {
      const next = new Set(current[proposal]);
      if (include) next.delete(item);
      else next.add(item);
      return { ...current, [proposal]: next };
    });
  const decision = useMutation({
    mutationFn: ({ proposal, decision, itemIds }: Selection) =>
      decideRemovalProposal(subject, object, proposal, decision, itemIds),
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
            // Everything except removals shows a field-level diff and is not destructive.
            const update = proposal.kind !== undefined && proposal.kind !== "remove-items";
            const pickable = canPickItems(proposal);
            const left = unpicked[proposal.id];
            const itemIds = pickedItemIds(proposal, left);
            const total = proposal.diff?.length ?? 0;
            const none = itemIds !== undefined && itemIds.length === 0;
            return (
              <li key={proposal.id} className="grid gap-2 pb-3 last:pb-0">
                <p className="text-sm font-medium">{heading(proposal)}</p>
                {update ? (
                  <>
                    <ul className="grid max-h-[40dvh] gap-2 overflow-y-auto">
                      {proposal.diff?.map((change) => (
                        <ItemDiff
                          key={change.id}
                          change={change}
                          {...(pickable
                            ? {
                                picked: !left?.has(change.id),
                                onPick: (include: boolean) => pick(proposal.id, change.id, include),
                              }
                            : {})}
                        />
                      ))}
                    </ul>
                    {pickable && (
                      <p className="text-xs text-muted-foreground" aria-live="polite">
                        {t("proposals.picked", { count: itemIds?.length ?? total, total })}
                      </p>
                    )}
                  </>
                ) : (
                  <>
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
                  </>
                )}
                {stale && <p className="text-sm text-muted-foreground">{t("proposals.stale")}</p>}
                {selected ? (
                  <>
                    <p role="status" className="text-sm">
                      {t(
                        selected.decision === "accept"
                          ? selected.itemIds
                            ? "proposals.confirmPartial"
                            : update
                              ? "proposals.confirmUpdate"
                              : "proposals.confirmRemoval"
                          : update
                            ? "proposals.confirmKeep"
                            : "proposals.confirmRejection",
                        { count: selected.itemIds?.length ?? 0 },
                      )}
                    </p>
                    <div className="flex flex-wrap gap-2">
                      <Button
                        className="min-h-11"
                        variant={
                          selected.decision === "accept" && !update ? "destructive" : "default"
                        }
                        disabled={
                          busy || query.isError || (selected.decision === "accept" && !canAccept)
                        }
                        onClick={() => decision.mutate(selected)}
                      >
                        {t(
                          selected.decision === "accept"
                            ? update
                              ? "proposals.confirmApply"
                              : "proposals.confirmAccept"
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
                          (choice === "accept" && (!canAccept || none))
                        }
                        onClick={() => {
                          decision.reset();
                          setSelection({
                            proposal,
                            decision: choice,
                            ...(choice === "accept" ? { itemIds } : {}),
                          });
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
