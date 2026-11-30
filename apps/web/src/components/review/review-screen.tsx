import { DEFAULT_DAILY_MIX_SECONDS, type WorkspaceColor } from "@mnemo/core";
import { ConfusionSuggestions } from "@/components/study/learning-aids";
import { CircleAlert, CircleCheck, GalleryVerticalEnd, Layers } from "lucide-react";
import { useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { PluginMixSteps } from "@/components/review/plugin-mix-steps";
import { EmptyState } from "@/components/empty-state";
import { usePracticeWeakSpots } from "@/components/renderers/review/review-helpers";
import { ReviewRunner } from "@/components/renderers/review/review-session";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { useAgentSend } from "@/hooks/use-agent-send";
import { useActiveWorkspace } from "@/hooks/use-data";
import { dailyMixQuery, useOverview, useScopeSource } from "@/hooks/use-review-scope";
import { queryClient } from "@/lib/api";
import { t } from "@/i18n";
import { WorkspaceTile } from "@/components/workspace-tile";
import { workspaceHue } from "@/lib/objects";
import { cn } from "@/lib/utils";
import { useUiStore, type ReviewRun } from "@/stores/ui";

/** Review tab / view: pick all workspaces or one, then run a mixed deck + vocab session. */
export function ReviewScreen({ className }: { className?: string }) {
  const run = useUiStore((s) => s.reviewRun);
  const start = useUiStore((s) => s.startReview);
  if (run?.durationSeconds !== undefined && run.scope !== null)
    return (
      <DailyMixSession
        scope={run.scope}
        durationSeconds={run.durationSeconds}
        onClose={() => start(null)}
      />
    );
  if (run) return <MixedSession run={run} onClose={() => start(null)} />;
  return <ReviewPicker className={className} />;
}

function MixedSession({ run, onClose }: { run: NonNullable<ReviewRun>; onClose: () => void }) {
  const { scope, durationSeconds } = run;
  const dailyMix = durationSeconds !== undefined;
  const source = useScopeSource(scope, durationSeconds);
  const { data } = useOverview();
  const { workspace } = useActiveWorkspace();
  const { send, ready } = useAgentSend(scope ?? workspace?.id);
  const onPractice = usePracticeWeakSpots(ready ? send : null);
  const title =
    scope === null
      ? t("review.allWorkspaces")
      : (data?.workspaces.find((w) => w.id === scope)?.name ?? t("review.title"));
  return (
    <ReviewRunner
      title={dailyMix ? t("review.dailyMix") : title}
      source={source}
      subjectHue={(subjectId) => {
        const color = data?.workspaces.find((w) => w.id === subjectId)?.color;
        return color ? workspaceHue(color) : undefined;
      }}
      onClose={onClose}
      onPractice={onPractice}
      emptyText={t(dailyMix ? "review.mixEmpty" : "review.nothingDueAll")}
    />
  );
}

/**
 * Daily mix: due learning-mode (plugin) steps first, through each plugin's review route, then the
 * core FSRS steps in the regular runner. Both come from one plan, in the plan's order per kind.
 */
function DailyMixSession({
  scope,
  durationSeconds,
  onClose,
}: {
  scope: string;
  durationSeconds: number;
  onClose: () => void;
}) {
  const query = dailyMixQuery(scope, durationSeconds);
  const plan = useQuery(query);
  const [pluginsDone, setPluginsDone] = useState(false);
  // Each start plans afresh: drop the cached plan when the session ends.
  useEffect(
    () => () =>
      queryClient.removeQueries({ queryKey: dailyMixQuery(scope, durationSeconds).queryKey }),
    [scope, durationSeconds],
  );
  const pluginSteps = plan.data?.steps.filter((step) => step.plugin) ?? [];
  const coreSteps = (plan.data?.steps.length ?? 0) - pluginSteps.length;

  // Loading and errors stay with the core runner, which reads the same cached plan.
  if (pluginSteps.length && !pluginsDone)
    return (
      <PluginMixSteps
        title={t("review.dailyMix")}
        subjectId={scope}
        steps={pluginSteps}
        onDone={() => setPluginsDone(true)}
        onClose={onClose}
      />
    );
  if (pluginSteps.length && coreSteps === 0)
    return (
      <EmptyState
        icon={CircleCheck}
        title={t("review.mixPluginDone")}
        description={t("review.mixPluginDoneBody")}
        action={
          <Button size="sm" onClick={onClose}>
            {t("common.close")}
          </Button>
        }
      />
    );
  return <MixedSession run={{ scope, durationSeconds }} onClose={onClose} />;
}

function ReviewPicker({ className }: { className?: string | undefined }) {
  const { data, isLoading, error, refetch } = useOverview();
  const active = useUiStore((s) => s.activeWorkspaceId);
  const start = useUiStore((s) => s.startReview);
  const mixSubject =
    data?.workspaces.find((subject) => subject.id === active) ?? data?.workspaces[0];

  return (
    <div className={cn("mx-auto w-full max-w-xl space-y-5", className)} data-testid="review-picker">
      {isLoading ? (
        <div className="space-y-3" aria-busy="true">
          <Skeleton className="h-20 rounded-xl" />
          <Skeleton className="h-14 rounded-xl" />
          <Skeleton className="h-14 rounded-xl" />
        </div>
      ) : error || !data ? (
        <EmptyState
          icon={CircleAlert}
          title={t("review.errorTitle")}
          description={error?.message ?? ""}
          action={
            <Button variant="outline" size="sm" onClick={() => void refetch()}>
              {t("common.retry")}
            </Button>
          }
        />
      ) : data.workspaces.length === 0 ? (
        <EmptyState
          icon={GalleryVerticalEnd}
          title={t("review.emptyTitle")}
          description={t("stats.noWorkspaces")}
        />
      ) : (
        <>
          {mixSubject && (
            <form
              className="space-y-3 rounded-xl border bg-card p-4"
              onSubmit={(event) => {
                event.preventDefault();
                const minutes = Number(new FormData(event.currentTarget).get("minutes"));
                start({ scope: mixSubject.id, durationSeconds: minutes * 60 });
              }}
            >
              <div>
                <h2 className="font-semibold">{t("review.dailyMix")}</h2>
                <p className="text-sm text-muted-foreground">{mixSubject.name}</p>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <label className="min-w-36 flex-1 space-y-1 text-sm font-medium">
                  <span>{t("review.mixMinutes")}</span>
                  <Input
                    className="h-11"
                    name="minutes"
                    type="number"
                    min={1}
                    max={60}
                    step={1}
                    required
                    defaultValue={DEFAULT_DAILY_MIX_SECONDS / 60}
                  />
                </label>
                <Button type="submit" className="h-11 shrink-0">
                  {t("review.mixStart")}
                </Button>
              </div>
            </form>
          )}
          <ScopeButton
            label={t("review.allWorkspaces")}
            due={data.today.due}
            fresh={data.today.newCount}
            onStart={() => start({ scope: null })}
            primary
          />
          {active && <ConfusionSuggestions wsId={active} />}
          <ul className="space-y-2" aria-label={t("stats.workspaces")}>
            {data.workspaces.map((w) => (
              <li key={w.id}>
                <ScopeButton
                  label={w.name}
                  color={w.color}
                  due={w.due}
                  fresh={w.newCount}
                  onStart={() => start({ scope: w.id })}
                />
              </li>
            ))}
          </ul>
          {data.today.due + data.today.newCount === 0 && (
            <EmptyState
              icon={Layers}
              title={t("review.emptyTitle")}
              description={t("review.emptyBody")}
            />
          )}
        </>
      )}
    </div>
  );
}

function ScopeButton({
  label,
  color,
  due,
  fresh,
  onStart,
  primary = false,
}: {
  label: string;
  color?: WorkspaceColor;
  due: number;
  fresh: number;
  onStart: () => void;
  primary?: boolean;
}) {
  const total = due + fresh;
  return (
    <div
      className={cn(
        "flex min-h-14 items-center gap-3 rounded-xl border p-3 pl-4",
        primary && "bg-card p-4",
      )}
    >
      {color && <WorkspaceTile color={color} />}
      <div className="min-w-0 flex-1">
        <p className={cn("truncate text-sm font-medium", primary && "text-base")}>{label}</p>
        <p className="text-xs text-muted-foreground tabular-nums">
          {t("review.queueMeta", { due, new: fresh })}
        </p>
      </div>
      <Button
        variant={primary ? "default" : "outline"}
        className="h-11 shrink-0 sm:h-9"
        disabled={total === 0}
        onClick={onStart}
        aria-label={t("review.startScope", { name: label })}
      >
        {t("review.start")}
      </Button>
    </div>
  );
}
