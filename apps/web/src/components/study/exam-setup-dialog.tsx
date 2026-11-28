import {
  EXAM_PARTS,
  GRADE_SCALES,
  type CreateExamBody,
  type ExamDto,
  type ExamPart,
  type GradeScale,
} from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { useWorkspaces } from "@/hooks/use-data";
import { t } from "@/i18n";
import { api } from "@/lib/api";
import { useUiStore } from "@/stores/ui";

const DURATIONS = [10, 20, 30, 45, 60, 90] as const;
const DEFAULT_MIX: Record<ExamPart, number> = {
  cards: 10,
  quiz: 5,
  vocab: 5,
  timeline: 1,
  math: 3,
};

/** Workspace, time, question mix and grading scale, then starts the exam. */
export function ExamSetupDialog() {
  const open = useUiStore((s) => s.examSetupOpen);
  const setOpen = useUiStore((s) => s.setExamSetupOpen);
  const setRun = useUiStore((s) => s.setExamRun);
  const active = useUiStore((s) => s.activeWorkspaceId);
  const { data: workspaces } = useWorkspaces();
  const [chosen, setWsId] = useState<string>("");
  const wsId = chosen || active || workspaces?.[0]?.id || "";
  const [duration, setDuration] = useState(30);
  const [mix, setMix] = useState(DEFAULT_MIX);
  const [scale, setScale] = useState<GradeScale>("de");

  const start = useMutation({
    mutationFn: (body: CreateExamBody) => api<ExamDto>("POST", `/workspaces/${wsId}/exams`, body),
    onSuccess: (exam) => {
      if (exam.missing.length)
        toast.message(
          t("exam.missing", { parts: exam.missing.map((p) => t(`exam.part.${p}`)).join(", ") }),
        );
      setRun({ exam, scale });
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    start.mutate({ durationMin: duration, mix });
  };
  const total = Object.values(mix).reduce((n, v) => n + v, 0);

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>{t("exam.setupTitle")}</DialogTitle>
            <DialogDescription>{t("exam.setupIntro")}</DialogDescription>
          </DialogHeader>
          <div className="grid gap-1.5">
            <Label htmlFor="exam-ws">{t("plan.workspace")}</Label>
            <select
              id="exam-ws"
              value={wsId}
              onChange={(e) => setWsId(e.target.value)}
              className="h-9 rounded-md border bg-background px-3 text-sm"
            >
              {workspaces?.map((w) => (
                <option key={w.id} value={w.id}>
                  {w.name}
                </option>
              ))}
            </select>
          </div>
          <div className="grid gap-1.5">
            <Label>{t("exam.duration")}</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={String(duration)}
              onValueChange={(v) => v && setDuration(Number(v))}
              className="flex-wrap"
            >
              {DURATIONS.map((d) => (
                <ToggleGroupItem key={d} value={String(d)} aria-label={t("exam.minutes", { n: d })}>
                  {d}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          <fieldset className="grid gap-2">
            <legend className="mb-1 text-sm font-medium">{t("exam.mix")}</legend>
            <div className="grid grid-cols-2 gap-2">
              {EXAM_PARTS.map((p) => (
                <div key={p} className="flex items-center justify-between gap-2">
                  <Label htmlFor={`mix-${p}`} className="font-normal">
                    {t(`exam.part.${p}`)}
                  </Label>
                  <Input
                    id={`mix-${p}`}
                    type="number"
                    min={0}
                    max={100}
                    inputMode="numeric"
                    className="h-8 w-16"
                    value={mix[p]}
                    onChange={(e) =>
                      setMix((m) => ({
                        ...m,
                        [p]: Math.max(0, Math.min(100, Number(e.target.value) || 0)),
                      }))
                    }
                  />
                </div>
              ))}
            </div>
          </fieldset>
          <div className="grid gap-1.5">
            <Label>{t("exam.scale")}</Label>
            <ToggleGroup
              type="single"
              variant="outline"
              value={scale}
              onValueChange={(v) => v && setScale(v as GradeScale)}
            >
              {GRADE_SCALES.map((s) => (
                <ToggleGroupItem key={s} value={s}>
                  {t(`exam.scale.${s}`)}
                </ToggleGroupItem>
              ))}
            </ToggleGroup>
          </div>
          {start.error && (
            <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">
              {start.error.message}
            </p>
          )}
          <DialogFooter>
            <Button type="submit" disabled={!wsId || total === 0 || start.isPending}>
              {t("exam.begin")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
