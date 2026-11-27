import { motion, useReducedMotion } from "framer-motion";
import { CircleAlert, CircleCheck, X } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { ReviewQueue } from "./use-review-queue";

export function ReviewTopBar({
  title,
  q,
  onClose,
  className,
}: {
  title: string;
  q: ReviewQueue;
  onClose: () => void;
  className?: string;
}) {
  const total = q.units.length;
  const pos = Math.min(q.index + 1, total);
  return (
    <div className={cn("flex items-center gap-4", className)}>
      <Button
        variant="outline"
        size="icon"
        className="size-11 shrink-0 rounded-xl"
        aria-label={t("review.close")}
        onClick={onClose}
      >
        <X />
      </Button>
      <div className="min-w-0 flex-1 space-y-2">
        <div className="flex items-baseline justify-between gap-3 text-[13px] text-muted-foreground">
          <span className="truncate">{title}</span>
          {total > 0 && (
            <span className="tabular-nums" aria-live="polite">
              {pos} / {total}
            </span>
          )}
        </div>
        <Progress
          value={total ? (q.index / total) * 100 : 0}
          className="h-1"
          aria-label={t("review.progress")}
        />
      </div>
    </div>
  );
}

/** Loading, error, empty and summary screens shared by both layouts. */
export function ReviewStatus({ q, onClose }: { q: ReviewQueue; onClose: () => void }): ReactNode {
  const reduce = useReducedMotion();
  if (q.status === "loading") {
    return (
      <div className="mx-auto w-full max-w-xl space-y-4" aria-busy="true">
        <Skeleton className="h-72 rounded-xl" />
        <Skeleton className="mx-auto h-10 w-40" />
      </div>
    );
  }
  if (q.status === "error") {
    return (
      <EmptyState
        icon={CircleAlert}
        title={t("review.errorTitle")}
        description={q.error ?? ""}
        action={
          <Button variant="outline" size="sm" onClick={q.reload}>
            {t("common.retry")}
          </Button>
        }
      />
    );
  }
  if (q.units.length === 0) {
    return (
      <EmptyState
        icon={CircleCheck}
        title={t("review.emptyTitle")}
        description={t("review.nothingDue")}
        action={
          <Button variant="outline" size="sm" onClick={onClose}>
            {t("review.back")}
          </Button>
        }
      />
    );
  }
  // done
  return (
    <div className="flex flex-col items-center gap-4 py-12 text-center" data-testid="review-done">
      <motion.div
        initial={reduce ? false : { scale: 0.6, opacity: 0 }}
        animate={{ scale: 1, opacity: 1 }}
        transition={{ duration: 0.3, ease: "easeOut" }}
        className="flex size-12 items-center justify-center rounded-full border text-emerald-600"
      >
        <CircleCheck className="size-6" strokeWidth={1.75} aria-hidden />
      </motion.div>
      <div className="space-y-1">
        <h2 className="text-lg">{t("review.doneTitle")}</h2>
        <p className="text-[13px] text-muted-foreground">
          {t("review.doneBody", { n: q.reviewed, again: q.counts.again })}
        </p>
      </div>
      <Button onClick={onClose}>{t("review.back")}</Button>
    </div>
  );
}

export function FaceBadge({ label }: { label: string }) {
  return (
    <Badge variant="secondary" className="font-normal">
      {label}
    </Badge>
  );
}
