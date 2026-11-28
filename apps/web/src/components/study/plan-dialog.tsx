import type { PlanSummary, PutPlanBody } from "@mnemo/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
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
import { Skeleton } from "@/components/ui/skeleton";
import { useObjects, useWorkspaces } from "@/hooks/use-data";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { useUiStore } from "@/stores/ui";
import { PlanFacts } from "./plan-facts";

const planKey = (ws: string) => ["plan", ws] as const;

function todayPlus(days: number): string {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;
}

/** Exam date + covered decks/vocab for one workspace, with today's numbers after saving. */
export function PlanDialog() {
  const wsId = useUiStore((s) => s.planWorkspace);
  // Keyed: drafts start fresh for each workspace.
  return <PlanDialogBody key={wsId ?? "none"} wsId={wsId} />;
}

function PlanDialogBody({ wsId }: { wsId: string | null }) {
  const setWs = useUiStore((s) => s.setPlanWorkspace);
  const open = wsId !== null;
  const { data: workspaces } = useWorkspaces();
  const ws = workspaces?.find((w) => w.id === wsId);
  const objects = useObjects(wsId ?? undefined).data?.filter(
    (o) => o.type === "deck" || o.type === "vocab",
  );
  const current = useQuery({
    queryKey: planKey(wsId ?? ""),
    queryFn: () => api<{ summary: PlanSummary | null }>("GET", `/workspaces/${wsId}/plan`),
    enabled: open,
  });
  const summary = current.data?.summary ?? null;
  // Unedited fields show the saved plan (or defaults).
  const [dateDraft, setDate] = useState<string | null>(null);
  const [pickedDraft, setPickedDraft] = useState<string[] | null>(null);
  const date = dateDraft ?? summary?.plan.examDate ?? todayPlus(21);
  const picked = pickedDraft ?? summary?.plan.objectIds ?? [];
  const setPicked = (f: (p: string[]) => string[]) => setPickedDraft(f(picked));

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: planKey(wsId ?? "") });
    await queryClient.invalidateQueries({ queryKey: qk.overview });
  };
  const save = useMutation({
    mutationFn: (body: PutPlanBody) => api<PlanSummary>("PUT", `/workspaces/${wsId}/plan`, body),
    onSuccess: refresh,
    onError: (e) => toast.error(e.message),
  });
  const remove = useMutation({
    mutationFn: () => api("DELETE", `/workspaces/${wsId}/plan`),
    onSuccess: async () => {
      await refresh();
      setWs(null);
    },
    onError: (e) => toast.error(e.message),
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    save.mutate({ examDate: date, objectIds: picked });
  };
  const toggle = (id: string, on: boolean) =>
    setPicked((p) => (on ? [...new Set([...p, id])] : p.filter((x) => x !== id)));

  return (
    <Dialog open={open} onOpenChange={(o) => !o && setWs(null)}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto sm:max-w-md">
        <form onSubmit={submit} className="grid gap-4">
          <DialogHeader>
            <DialogTitle>
              {t("plan.title")}
              {ws ? `: ${ws.name}` : ""}
            </DialogTitle>
            <DialogDescription>{t("plan.intro")}</DialogDescription>
          </DialogHeader>
          {current.isLoading ? (
            <Skeleton className="h-32 w-full" />
          ) : (
            <>
              <div className="grid gap-1.5">
                <Label htmlFor="plan-date">{t("plan.date")}</Label>
                <Input
                  id="plan-date"
                  type="date"
                  required
                  min={todayPlus(0)}
                  value={date}
                  onChange={(e) => setDate(e.target.value)}
                />
              </div>
              <fieldset className="grid gap-2">
                <legend className="mb-1 text-sm font-medium">{t("plan.objects")}</legend>
                {objects && objects.length === 0 && (
                  <p className="text-[13px] text-muted-foreground">{t("plan.noObjects")}</p>
                )}
                {objects && objects.length > 0 && (
                  <>
                    <div className="flex items-center gap-2">
                      <Checkbox
                        id="plan-all"
                        checked={picked.length === 0}
                        onCheckedChange={(v) => v === true && setPicked(() => [])}
                      />
                      <Label htmlFor="plan-all" className="font-normal">
                        {t("plan.allObjects")}
                      </Label>
                    </div>
                    {objects.map((o) => (
                      <div key={o.id} className="flex items-center gap-2 pl-6">
                        <Checkbox
                          id={`plan-${o.id}`}
                          checked={picked.includes(o.id)}
                          onCheckedChange={(v) => toggle(o.id, v === true)}
                        />
                        <Label htmlFor={`plan-${o.id}`} className="font-normal">
                          {o.title}
                          <span className="ml-1 text-xs text-muted-foreground">
                            ({o.itemCount})
                          </span>
                        </Label>
                      </div>
                    ))}
                  </>
                )}
              </fieldset>
              {summary && <PlanFacts s={summary} />}
            </>
          )}
          <DialogFooter className="gap-2">
            {summary && (
              <Button
                type="button"
                variant="ghost"
                className="sm:mr-auto"
                disabled={remove.isPending}
                onClick={() => remove.mutate()}
              >
                {t("plan.remove")}
              </Button>
            )}
            <Button type="submit" disabled={!date || save.isPending}>
              {t("plan.save")}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}
