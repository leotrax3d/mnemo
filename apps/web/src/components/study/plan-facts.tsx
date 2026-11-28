import type { PlanSummary } from "@mnemo/core";
import { CalendarClock, TriangleAlert } from "lucide-react";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

function countdownText(s: PlanSummary): string {
  if (s.daysLeft < 0) return t("plan.past");
  if (s.daysLeft === 0) return t("plan.examToday");
  if (s.daysLeft === 1) return t("plan.oneDay");
  return t("plan.daysLeft", { n: s.daysLeft });
}

/** Countdown, today's target and warnings of one plan. */
export function PlanFacts({ s, className }: { s: PlanSummary; className?: string }) {
  return (
    <div className={cn("space-y-2", className)} data-testid="plan-facts">
      <p className="flex items-center gap-2 text-sm font-medium">
        <CalendarClock className="size-4 text-muted-foreground" aria-hidden />
        {countdownText(s)}
      </p>
      {s.daysLeft >= 0 && (
        <>
          <p className="text-sm tabular-nums">
            {t("plan.today", { n: s.dailyTarget, min: s.estMinutes })}
          </p>
          <p className="text-xs text-muted-foreground tabular-nums">
            {t("plan.detail", { newToday: s.newToday, due: s.dueToday, left: s.newRemaining })} ·{" "}
            {t("plan.retention", { pct: Math.round(s.desiredRetention * 100) })}
          </p>
        </>
      )}
      {s.warnings.map((w) => (
        <p key={w} role="alert" className="flex gap-2 text-xs text-amber-700 dark:text-amber-400">
          <TriangleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
          {t(`plan.warn.${w}`, { n: s.newPerDay, min: s.estMinutes })}
        </p>
      ))}
    </div>
  );
}
