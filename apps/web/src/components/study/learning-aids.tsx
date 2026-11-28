import { itemKey, type ConfusionPair, type ItemRef } from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { GitCompareArrows, Lightbulb, X } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { useAgentSend } from "@/hooks/use-agent-send";
import { t } from "@/i18n";
import { api, queryClient } from "@/lib/api";
import { comparisonRequest, confusionsKey, useConfusions, usePartners } from "@/lib/confusions";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

/** "Often confused with X" under an item (renders nothing when there is no pair). */
export function ConfusedWith({
  wsId,
  item,
  className,
}: {
  wsId: string | null | undefined;
  item: ItemRef;
  className?: string;
}) {
  const partners = usePartners(wsId).get(itemKey(item));
  if (!partners?.length) return null;
  return (
    <p
      className={cn(
        "flex items-center gap-1.5 text-xs text-amber-700 dark:text-amber-400",
        className,
      )}
      data-testid="confused-with"
    >
      <GitCompareArrows className="size-3.5 shrink-0" aria-hidden />
      {t("confusion.often", { other: partners.join(", ") })}
    </p>
  );
}

/** Suggestions for confused pairs: make a comparison card, or dismiss. */
export function ConfusionSuggestions({ wsId, className }: { wsId: string; className?: string }) {
  const { data } = useConfusions(wsId);
  const { send, ready } = useAgentSend(wsId);
  const dismiss = useMutation({
    mutationFn: (p: ConfusionPair) =>
      api("POST", `/workspaces/${wsId}/confusions/dismiss`, {
        a: { objectId: p.a.objectId, itemId: p.a.itemId },
        b: { objectId: p.b.objectId, itemId: p.b.itemId },
      }),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: confusionsKey(wsId) }),
    onError: (e) => toast.error(e.message),
  });
  if (!data?.length) return null;
  return (
    <section
      className={cn(
        "space-y-2 rounded-xl border border-amber-200 p-3 dark:border-amber-900",
        className,
      )}
      aria-labelledby="confusions-heading"
      data-testid="confusion-suggestions"
    >
      <h2 id="confusions-heading" className="flex items-center gap-2 text-sm font-medium">
        <GitCompareArrows className="size-4 text-amber-600" aria-hidden />
        {t("confusion.title")}
      </h2>
      <ul className="space-y-2">
        {data.slice(0, 3).map((p) => (
          <li key={`${itemKey(p.a)}|${itemKey(p.b)}`} className="flex flex-wrap items-center gap-2">
            <span className="min-w-0 flex-1 text-[13px]">
              {t("confusion.pair", { a: p.a.label, b: p.b.label, n: p.count })}
            </span>
            {ready && (
              <Button
                size="sm"
                variant="outline"
                onClick={() =>
                  void send({ text: comparisonRequest(p) }).then((ok) => {
                    if (ok) {
                      toast.success(t("confusion.asked"));
                      dismiss.mutate(p);
                    }
                  })
                }
              >
                {t("confusion.compare")}
              </Button>
            )}
            <Button
              size="icon-sm"
              variant="ghost"
              aria-label={t("confusion.dismiss")}
              onClick={() => dismiss.mutate(p)}
            >
              <X />
            </Button>
          </li>
        ))}
      </ul>
    </section>
  );
}

/** Opens Feynman mode for a topic. */
export function ExplainButton({
  wsId,
  topic,
  size = "sm",
  className,
}: {
  wsId: string | null | undefined;
  topic: string;
  size?: "sm" | "default";
  className?: string;
}) {
  const open = useUiStore((s) => s.setFeynman);
  if (!wsId) return null;
  return (
    <Button
      variant="outline"
      size={size}
      className={className}
      onClick={() => open({ wsId, topic })}
    >
      <Lightbulb className="size-3.5" />
      {t("feynman.open")}
    </Button>
  );
}
