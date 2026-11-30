import { GRADES, type DailyMixRouteStep, type Grade } from "@mnemo/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { CircleAlert, Puzzle, X } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { pluginLabel } from "@/lib/stats";

interface PluginReviewItem {
  id: string;
  prompt: string;
  answer: string;
}

/** Plugin review steps of a daily mix, one at a time, through the plugin review route. */
export function PluginMixSteps({
  title,
  subjectId,
  steps,
  onDone,
  onClose,
}: {
  title: string;
  subjectId: string;
  steps: DailyMixRouteStep[];
  onDone: () => void;
  onClose: () => void;
}) {
  const [index, setIndex] = useState(0);
  const step = steps[index];
  const next = () => {
    if (index + 1 >= steps.length) onDone();
    else setIndex(index + 1);
  };
  return (
    <div className="mx-auto flex w-full max-w-xl flex-col gap-4" data-testid="plugin-mix-steps">
      <header className="flex min-h-11 items-center gap-2">
        <div className="min-w-0 flex-1">
          <h2 className="truncate font-semibold">{title}</h2>
          <p className="text-xs text-muted-foreground tabular-nums">
            {t("review.mixPluginStep", { i: index + 1, n: steps.length })}
          </p>
        </div>
        <Button
          variant="ghost"
          size="icon"
          className="size-11 sm:size-9"
          onClick={onClose}
          aria-label={t("common.close")}
        >
          <X className="size-4" aria-hidden />
        </Button>
      </header>
      {step?.plugin && (
        <PluginMixStep
          key={step.id}
          subjectId={subjectId}
          plugin={step.plugin}
          objectId={step.objectId}
          itemId={step.itemId}
          onNext={next}
        />
      )}
    </div>
  );
}

function PluginMixStep({
  subjectId,
  plugin,
  objectId,
  itemId,
  onNext,
}: {
  subjectId: string;
  plugin: string;
  objectId: string;
  itemId: string;
  onNext: () => void;
}) {
  const path = `/workspaces/${subjectId}/plugins/${encodeURIComponent(plugin)}/objects/${objectId}`;
  const due = useQuery({
    queryKey: ["daily-mix-plugin", path],
    queryFn: () => api<PluginReviewItem[]>("GET", `${path}/review`),
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  const [revealed, setRevealed] = useState(false);
  const grade = useMutation({
    mutationFn: (value: Grade) => api("POST", `${path}/review`, { itemId, grade: value }),
    onSuccess: onNext,
  });
  const item = due.data?.find((entry) => entry.id === itemId);

  return (
    <section
      className="space-y-4 rounded-xl border bg-card p-5"
      aria-label={pluginLabel(plugin)}
      data-testid="plugin-mix-step"
    >
      <p className="flex items-center gap-2 text-xs font-medium text-muted-foreground capitalize">
        <Puzzle className="size-4" strokeWidth={1.75} aria-hidden />
        {pluginLabel(plugin)}
      </p>
      {due.isPending ? (
        <div className="space-y-2" aria-busy="true">
          <Skeleton className="h-6 w-3/4" />
          <Skeleton className="h-11 w-32" />
        </div>
      ) : due.error ? (
        <EmptyState
          icon={CircleAlert}
          title={t("review.errorTitle")}
          description={due.error.message}
          className="py-4"
          action={
            <div className="flex flex-wrap justify-center gap-2">
              <Button variant="outline" className="h-11 sm:h-9" onClick={() => void due.refetch()}>
                {t("common.retry")}
              </Button>
              <Button variant="ghost" className="h-11 sm:h-9" onClick={onNext}>
                {t("review.mixPluginSkip")}
              </Button>
            </div>
          }
        />
      ) : !item ? (
        <div className="space-y-3">
          <p className="text-sm text-muted-foreground">{t("review.mixPluginGone")}</p>
          <Button variant="outline" className="h-11 sm:h-9" onClick={onNext}>
            {t("review.mixPluginSkip")}
          </Button>
        </div>
      ) : (
        <>
          <p className="text-base whitespace-pre-wrap">{item.prompt}</p>
          {revealed ? (
            <>
              <p className="border-t pt-4 text-sm whitespace-pre-wrap" data-testid="plugin-answer">
                {item.answer}
              </p>
              <div
                className="grid grid-cols-2 gap-2 sm:grid-cols-4"
                role="group"
                aria-label={t("review.gradeGroup")}
              >
                {GRADES.map((value) => (
                  <Button
                    key={value}
                    variant={value === "good" ? "default" : "outline"}
                    className="h-11 sm:h-9"
                    disabled={grade.isPending}
                    onClick={() => grade.mutate(value)}
                  >
                    {t(`grade.${value}`)}
                  </Button>
                ))}
              </div>
              {grade.error && (
                <p role="alert" className="text-sm text-destructive">
                  {grade.error.message}
                </p>
              )}
            </>
          ) : (
            <Button className="h-11 w-full sm:h-9 sm:w-auto" onClick={() => setRevealed(true)}>
              {t("review.mixPluginShow")}
            </Button>
          )}
        </>
      )}
    </section>
  );
}
