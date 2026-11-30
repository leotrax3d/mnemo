import type { StatsOverview } from "@mnemo/core";
import { ChartColumn, CircleAlert, Flame, Puzzle } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { ExamsSection, PlansSection } from "@/components/study/stats-sections";
import { useOverview } from "@/hooks/use-review-scope";
import { t } from "@/i18n";
import { WorkspaceTile } from "@/components/workspace-tile";
import { dayLabel, heatColumns, heatLevel, pluginLabel, weekdayShort } from "@/lib/stats";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

const CARD = "rounded-xl border bg-card p-5";
/** DESIGN.md: 4 zinc shades. */
const SHADES = [
  "bg-zinc-100 dark:bg-zinc-800/70",
  "bg-zinc-300 dark:bg-zinc-600",
  "bg-zinc-500 dark:bg-zinc-400",
  "bg-zinc-900 dark:bg-zinc-100",
] as const;

/** Stats: streak, today's tiles, 12-week heatmap, 7-day forecast, workspaces, start button. */
export function StatsPage({ className }: { className?: string }) {
  const { data, isLoading, error, refetch } = useOverview();
  const start = useUiStore((s) => s.startReview);

  if (isLoading) {
    return (
      <div className={cn("space-y-4", className)} aria-busy="true">
        <Skeleton className="h-24 rounded-xl" />
        <div className="grid grid-cols-3 gap-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-20 rounded-xl" />
          ))}
        </div>
        <Skeleton className="h-56 rounded-xl" />
      </div>
    );
  }
  if (error || !data) {
    return (
      <EmptyState
        icon={CircleAlert}
        title={t("stats.errorTitle")}
        description={error?.message ?? ""}
        action={
          <Button variant="outline" size="sm" onClick={() => void refetch()}>
            {t("common.retry")}
          </Button>
        }
      />
    );
  }
  const total = data.today.due + data.today.newCount;
  const noHistory = data.heatmap.every((d) => d.reviews === 0);

  return (
    <div className={cn("space-y-4", className)} data-testid="stats-page">
      <StreakCard streak={data.streak} best={data.bestStreak} />
      <div className="grid grid-cols-3 gap-3">
        <Tile label={t("stats.due")} value={String(data.today.due)} />
        <Tile label={t("stats.reviewed")} value={String(data.today.reviewed)} />
        <Tile
          label={t("stats.retention")}
          value={data.retention === null ? "–" : `${Math.round(data.retention * 100)}%`}
          title={t("stats.retentionHint")}
        />
      </div>
      {noHistory ? (
        <div className={CARD}>
          <EmptyState
            icon={ChartColumn}
            title={t("stats.emptyTitle")}
            description={t("stats.emptyBody")}
            className="py-6"
          />
        </div>
      ) : (
        <Heatmap days={data.heatmap} />
      )}
      <Forecast days={data.forecast} />
      <PlansSection plans={data.plans ?? []} workspaceIds={data.workspaces.map((w) => w.id)} />
      <ExamsSection exams={data.exams ?? []} />
      <PluginAttempts list={data.pluginAttempts ?? []} />
      <Workspaces list={data.workspaces} />
      <div className="sticky bottom-0 bg-gradient-to-t from-background from-60% to-transparent pt-4 pb-1">
        <Button
          className="h-14 w-full rounded-xl text-base sm:h-11"
          disabled={total === 0}
          onClick={() => start({ scope: null })}
        >
          {total === 0 ? t("review.emptyTitle") : t("review.startN", { n: total })}
        </Button>
      </div>
    </div>
  );
}

function StreakCard({ streak, best }: { streak: number; best: number }) {
  return (
    <section
      className={cn(CARD, "flex items-center gap-4")}
      aria-label={t("stats.streakMeta", { best })}
    >
      <div className="flex size-12 shrink-0 items-center justify-center rounded-xl bg-orange-50 text-orange-600 dark:bg-orange-950/50 dark:text-orange-500">
        <Flame className="size-6" strokeWidth={1.75} aria-hidden />
      </div>
      <div className="min-w-0">
        <p className="text-2xl font-semibold tracking-tight tabular-nums" data-testid="streak">
          {streak === 1 ? t("stats.streakDay") : t("stats.streakDays", { n: streak })}
        </p>
        <p className="text-[13px] text-muted-foreground">
          {streak === 0 ? t("stats.streakNone") : t("stats.streakMeta", { best })}
        </p>
      </div>
    </section>
  );
}

function Tile({ label, value, title }: { label: string; value: string; title?: string }) {
  return (
    <div className="min-w-0 rounded-xl border bg-card p-4" title={title}>
      <p className="truncate text-xs text-muted-foreground">{label}</p>
      <p className="pt-1 text-2xl font-semibold tracking-tight tabular-nums">{value}</p>
    </div>
  );
}

function Heatmap({ days }: { days: StatsOverview["heatmap"] }) {
  const max = Math.max(0, ...days.map((d) => d.reviews));
  const cols = heatColumns(days);
  const total = days.reduce((n, d) => n + d.reviews, 0);
  return (
    <section className={CARD} aria-labelledby="heat-title">
      <h2 id="heat-title" className="pb-4 text-sm font-semibold">
        {t("stats.heatmap")}
        <span className="sr-only">: {total}</span>
      </h2>
      <div className="flex gap-1" role="img" aria-label={`${t("stats.heatmap")}: ${total}`}>
        {cols.map((col, i) => (
          <div key={i} className="flex flex-1 flex-col gap-1">
            {Array.from({ length: 7 }, (_, r) => {
              const d = col[r];
              return (
                <div
                  key={r}
                  className={cn(
                    "aspect-square w-full rounded-[3px]",
                    d ? SHADES[heatLevel(d.reviews, max)] : "bg-transparent",
                  )}
                  title={
                    d ? t("stats.heatmapCell", { day: dayLabel(d.day), n: d.reviews }) : undefined
                  }
                  data-level={d ? heatLevel(d.reviews, max) : undefined}
                />
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex items-center gap-1.5 pt-3 text-xs text-muted-foreground" aria-hidden>
        {t("stats.less")}
        {SHADES.map((s) => (
          <span key={s} className={cn("size-2.5 rounded-[2px]", s)} />
        ))}
        {t("stats.more")}
      </div>
    </section>
  );
}

function Forecast({ days }: { days: StatsOverview["forecast"] }) {
  const max = Math.max(1, ...days.map((d) => d.due));
  return (
    <section className={CARD} aria-labelledby="fc-title">
      <h2 id="fc-title" className="pb-4 text-sm font-semibold">
        {t("stats.forecast")}
      </h2>
      <ol className="grid h-32 grid-cols-7 items-end gap-2" data-testid="forecast">
        {days.map((d, i) => {
          const label = i === 0 ? t("stats.today") : weekdayShort(d.day);
          return (
            <li
              key={d.day}
              className="flex h-full flex-col items-center justify-end gap-1"
              aria-label={t("stats.forecastBar", { day: label, n: d.due })}
            >
              <span className="text-xs text-muted-foreground tabular-nums" aria-hidden>
                {d.due}
              </span>
              <span
                aria-hidden
                className={cn(
                  "w-full max-w-8 rounded-t-[3px]",
                  i === 0 ? "bg-foreground" : "bg-zinc-300 dark:bg-zinc-600",
                )}
                style={{ height: `${Math.max(d.due ? 6 : 2, (d.due / max) * 80)}%` }}
              />
              <span className="truncate text-[11px] text-muted-foreground" aria-hidden>
                {label}
              </span>
            </li>
          );
        })}
      </ol>
    </section>
  );
}

/** Graded learning-mode attempts in the last 30 days; hidden until a mode was used. */
function PluginAttempts({ list }: { list: NonNullable<StatsOverview["pluginAttempts"]> }) {
  if (!list.length) return null;
  return (
    <section className={CARD} aria-labelledby="plugin-attempts-title" data-testid="plugin-attempts">
      <h2 id="plugin-attempts-title" className="flex items-center gap-2 pb-3 text-sm font-semibold">
        <Puzzle className="size-4 text-muted-foreground" strokeWidth={1.75} aria-hidden />
        {t("stats.pluginAttempts")}
      </h2>
      <ul className="space-y-2">
        {list.map((row) => (
          <li key={row.plugin} className="flex min-h-9 items-center gap-3 text-sm">
            <span className="min-w-0 flex-1 truncate capitalize">{pluginLabel(row.plugin)}</span>
            <span className="text-[13px] text-muted-foreground tabular-nums">
              {t("stats.pluginAttemptsRow", {
                n: row.attempts,
                pct: row.total ? Math.round((row.correct / row.total) * 100) : 0,
              })}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Workspaces({ list }: { list: StatsOverview["workspaces"] }) {
  const start = useUiStore((s) => s.startReview);
  if (!list.length) {
    return <p className="px-1 text-[13px] text-muted-foreground">{t("stats.noWorkspaces")}</p>;
  }
  return (
    <section className={cn(CARD, "px-2 py-2")} aria-label={t("stats.workspaces")}>
      <ul>
        {list.map((w) => (
          <li key={w.id}>
            <button
              type="button"
              className="flex min-h-12 w-full items-center gap-3 rounded-lg px-3 text-left outline-none hover:bg-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:hover:bg-transparent"
              disabled={w.due + w.newCount === 0}
              onClick={() => start({ scope: w.id })}
              aria-label={t("review.startScope", { name: w.name })}
            >
              <WorkspaceTile color={w.color} />
              <span className="min-w-0 flex-1 truncate text-sm">{w.name}</span>
              <span className="text-[13px] text-muted-foreground tabular-nums">
                {t("stats.wsDue", { n: w.due })}
              </span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
