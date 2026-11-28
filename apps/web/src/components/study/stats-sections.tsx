import type { ExamResultDto, PlanSummary } from "@mnemo/core";
import { CalendarPlus, GraduationCap } from "lucide-react";
import { Button } from "@/components/ui/button";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { PlanFacts } from "./plan-facts";

const CARD = "rounded-xl border bg-card p-5";

/** Stats: one card per study plan with countdown, today's target and warnings. */
export function PlansSection({
  plans,
  workspaceIds,
}: {
  plans: PlanSummary[];
  workspaceIds: string[];
}) {
  const openPlan = useUiStore((s) => s.setPlanWorkspace);
  const active = useUiStore((s) => s.activeWorkspaceId);
  const planned = (id: string) => plans.some((p) => p.workspaceId === id);
  // The open workspace, else the first one without a plan.
  const target =
    active && !planned(active) ? active : (workspaceIds.find((id) => !planned(id)) ?? null);
  return (
    <section className={cn(CARD, "space-y-3")} aria-labelledby="plans-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="plans-heading" className="text-sm font-medium">
          {t("plan.section")}
        </h2>
        {target && (
          <Button size="sm" variant="outline" onClick={() => openPlan(target)}>
            <CalendarPlus className="size-3.5" />
            {t("plan.add")}
          </Button>
        )}
      </div>
      {plans.length === 0 && <p className="text-[13px] text-muted-foreground">{t("plan.intro")}</p>}
      {plans.map((p) => (
        <div key={p.workspaceId} className="space-y-1 border-t pt-3 first-of-type:border-0">
          <div className="flex items-center justify-between gap-2">
            <p className="truncate text-sm font-medium">{p.workspaceName}</p>
            <Button size="sm" variant="ghost" onClick={() => openPlan(p.workspaceId)}>
              {t("plan.edit")}
            </Button>
          </div>
          <PlanFacts s={p} />
        </div>
      ))}
    </section>
  );
}

/** Stats: start an exam simulation; latest results with grade and weak topics. */
export function ExamsSection({ exams }: { exams: ExamResultDto[] }) {
  const openSetup = useUiStore((s) => s.setExamSetupOpen);
  return (
    <section className={cn(CARD, "space-y-3")} aria-labelledby="exams-heading">
      <div className="flex items-center justify-between gap-2">
        <h2 id="exams-heading" className="text-sm font-medium">
          {t("exam.section")}
        </h2>
        <Button size="sm" variant="outline" onClick={() => openSetup(true)}>
          <GraduationCap className="size-3.5" />
          {t("exam.start")}
        </Button>
      </div>
      {exams.length === 0 ? (
        <p className="text-[13px] text-muted-foreground">{t("exam.noResults")}</p>
      ) : (
        <ul className="divide-y" aria-label={t("exam.results")}>
          {exams.map((e) => (
            <li key={e.id} className="flex items-center gap-3 py-2">
              <span className="flex size-9 shrink-0 items-center justify-center rounded-lg border text-sm font-semibold">
                {e.grade}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-sm">{e.workspaceName}</span>
                <span className="block truncate text-xs text-muted-foreground">
                  {new Date(e.takenAt).toLocaleDateString()} · {e.percent}%
                  {e.weakTopics[0]
                    ? ` · ${e.weakTopics
                        .map((w) => w.topic)
                        .slice(0, 2)
                        .join(", ")}`
                    : ""}
                </span>
              </span>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
