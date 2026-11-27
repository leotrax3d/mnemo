import { GRADES } from "@mnemo/core";
import { motion, useReducedMotion } from "framer-motion";
import { CircleAlert, CircleCheck, Lightbulb, Target, X } from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { shortDuration } from "@/lib/time";
import { cn } from "@/lib/utils";
import type { QueueUnit, ReviewQueue } from "./use-review-queue";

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
export function ReviewStatus({
  q,
  onClose,
  onPractice,
  emptyText = t("review.nothingDue"),
}: {
  q: ReviewQueue;
  onClose: () => void;
  /** Shows "Practice weak spots" on the summary. */
  onPractice?: (() => void) | undefined;
  emptyText?: string;
}): ReactNode {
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
        description={emptyText}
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
    <div
      className="flex w-full max-w-sm flex-col items-center gap-5 py-10 text-center"
      data-testid="review-done"
    >
      <DoneCheck reduce={Boolean(reduce)} />
      <div className="space-y-1">
        <h2 className="text-lg">{t("review.doneTitle")}</h2>
        <p className="text-[13px] text-muted-foreground">
          {t("review.doneBody", { n: q.reviewed, again: q.counts.again })}
          {q.timeMs >= 1000 && <> · {t("review.doneTime", { time: shortDuration(q.timeMs) })}</>}
        </p>
      </div>
      <dl className="grid w-full grid-cols-4 gap-2" aria-label={t("review.gradeGroup")}>
        {GRADES.map((g) => (
          <div key={g} className="rounded-lg border px-2 py-2">
            <dt className="text-xs text-muted-foreground">{t(`grade.${g}`)}</dt>
            <dd
              className={cn(
                "text-base font-semibold tabular-nums",
                g === "again" && q.counts.again > 0 && "text-red-600 dark:text-red-400",
              )}
            >
              {q.counts[g]}
            </dd>
          </div>
        ))}
      </dl>
      <div className="flex w-full flex-col gap-2 sm:flex-row sm:justify-center">
        <Button className="h-11 sm:h-9" onClick={onClose}>
          {t("review.back")}
        </Button>
        {onPractice && (
          <Button variant="outline" className="h-11 sm:h-9" onClick={onPractice}>
            <Target />
            {t("review.practiceWeak")}
          </Button>
        )}
      </div>
    </div>
  );
}

/** The "small check animation" at the end of a session: a circle and a drawn tick. */
function DoneCheck({ reduce }: { reduce: boolean }) {
  const draw = (delay: number) =>
    reduce
      ? { initial: false as const }
      : {
          initial: { pathLength: 0, opacity: 0 },
          animate: { pathLength: 1, opacity: 1 },
          transition: { duration: 0.35, ease: "easeOut" as const, delay },
        };
  return (
    <svg
      viewBox="0 0 48 48"
      className="size-12 text-emerald-600 dark:text-emerald-500"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden
      data-testid="done-check"
    >
      <motion.circle cx="24" cy="24" r="22" {...draw(0)} />
      <motion.path d="M15 24.5l6 6 12-13" {...draw(0.25)} />
    </svg>
  );
}

/** After "Again": a quiet line offering the tutor for the card just missed. */
export function MissedRow({
  unit,
  onExplain,
  className,
}: {
  unit: QueueUnit;
  onExplain: () => void;
  className?: string;
}) {
  const text = unit.face.prompt
    .replace(/[*_`$>#]/g, "")
    .replace(/\s+/g, " ")
    .trim();
  return (
    <div
      className={cn("flex min-w-0 items-center gap-2 text-[13px] text-muted-foreground", className)}
      data-testid="missed-row"
    >
      <span className="shrink-0 text-red-600 dark:text-red-400">{t("review.missed")}</span>
      <span className="min-w-0 flex-1 truncate">{text}</span>
      <Button
        variant="ghost"
        size="sm"
        className="h-9 shrink-0"
        onClick={onExplain}
        aria-label={t("review.explainMissed", { text })}
      >
        <Lightbulb />
        {t("review.explain")}
      </Button>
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
