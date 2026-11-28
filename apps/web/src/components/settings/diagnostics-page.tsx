import type { CheckAction, DiagnosticCheck, DiagnosticsReport, SetupTask } from "@mnemo/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  CircleAlert,
  CircleCheck,
  CircleMinus,
  CircleX,
  Download,
  RefreshCw,
  Wand2,
} from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { diagnosticsKey, useSaveSetup, useSetupStatus } from "@/lib/setup";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

const ICON = {
  ok: { Icon: CircleCheck, cls: "text-emerald-600" },
  warn: { Icon: CircleAlert, cls: "text-amber-600" },
  fail: { Icon: CircleX, cls: "text-red-600" },
  skip: { Icon: CircleMinus, cls: "text-muted-foreground" },
} as const;

/** Settings → Diagnostics: the `mnemo doctor` checks with fix buttons and a redacted zip. */
export function DiagnosticsPage({ onOpenSection }: { onOpenSection: (s: string) => void }) {
  const { data, isFetching, error, refetch } = useQuery({
    queryKey: diagnosticsKey,
    queryFn: () => api<DiagnosticsReport>("GET", "/diagnostics"),
    staleTime: 0,
  });
  const setSetupOpen = useUiStore((s) => s.setSetupOpen);
  const setSettingsOpen = useUiStore((s) => s.setSettingsOpen);
  return (
    <section className="space-y-4" aria-labelledby="diag-heading">
      <div className="flex flex-wrap items-center gap-2">
        <h2 id="diag-heading" className="sr-only">
          {t("settings.diagnostics")}
        </h2>
        <p className="flex-1 text-[13px] text-muted-foreground">{t("diag.intro")}</p>
        <Button size="sm" variant="outline" disabled={isFetching} onClick={() => void refetch()}>
          <RefreshCw className={cn("size-3.5", isFetching && "animate-spin")} />
          {t("diag.run")}
        </Button>
        <Button
          size="sm"
          variant="outline"
          onClick={() => {
            setSettingsOpen(false);
            setSetupOpen(true);
          }}
        >
          <Wand2 className="size-3.5" />
          {t("settings.openSetup")}
        </Button>
      </div>
      {!data && isFetching && <Skeleton className="h-64 w-full" />}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error.message}
        </p>
      )}
      {data && (
        <ul className="divide-y rounded-xl border">
          {data.checks.map((c) => (
            <CheckRow
              key={c.id}
              c={c}
              onOpenSection={onOpenSection}
              onFixed={() => void refetch()}
            />
          ))}
        </ul>
      )}
      <div className="space-y-1">
        <Button size="sm" variant="outline" asChild>
          <a href="/api/diagnostics.zip" download>
            <Download className="size-3.5" />
            {t("diag.zip")}
          </a>
        </Button>
        <p className="text-xs text-muted-foreground">{t("diag.zipHint")}</p>
      </div>
    </section>
  );
}

function CheckRow({
  c,
  onOpenSection,
  onFixed,
}: {
  c: DiagnosticCheck;
  onOpenSection: (s: string) => void;
  onFixed: () => void;
}) {
  const { Icon, cls } = ICON[c.status];
  const fix = useMutation({
    mutationFn: async (a: CheckAction) => {
      if (a.kind === "open-settings") return onOpenSection(a.section);
      if (a.kind === "login") {
        const r = await api<{ opened: boolean; command: string }>("POST", "/setup/login", {
          provider: a.provider,
        });
        toast.message(
          r.opened
            ? t("setup.agents.loginOpened")
            : t("setup.agents.loginManual", { command: r.command }),
        );
        return;
      }
      const task =
        a.kind === "install"
          ? await api<SetupTask>("POST", "/setup/install", { provider: a.provider })
          : await api<SetupTask>("POST", "/setup/ollama-pull", { model: a.model });
      toast.message(task.label);
      for (;;) {
        await new Promise((r) => setTimeout(r, 1500));
        const s = await api<SetupTask>("GET", `/setup/tasks/${task.id}`);
        if (s.status === "error") throw new Error(s.error ?? "failed");
        if (s.status === "done") break;
      }
      await queryClient.invalidateQueries({ queryKey: qk.providers });
      onFixed();
    },
    onError: (e) => toast.error(e.message),
  });
  return (
    <li className="flex items-start gap-3 p-3" data-testid={`check-${c.id}`}>
      <Icon
        className={cn("mt-0.5 size-4 shrink-0", cls)}
        aria-label={t(`diag.status.${c.status}`)}
      />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="text-sm font-medium">{c.label}</p>
        <p className="text-xs text-muted-foreground">{c.detail}</p>
        {c.fix && c.status !== "ok" && <code className="block text-xs break-all">{c.fix}</code>}
      </div>
      {c.action && c.status !== "ok" && (
        <Button
          size="sm"
          variant="outline"
          disabled={fix.isPending}
          onClick={() => fix.mutate(c.action as CheckAction)}
        >
          {t("diag.fix")}
        </Button>
      )}
    </li>
  );
}

/** Auto-approve switch (Settings → Providers). */
export function AutoApproveToggle() {
  const { data } = useSetupStatus();
  const save = useSaveSetup();
  if (!data) return null;
  return (
    <div className="space-y-1 rounded-xl border p-3">
      <div className="flex items-center gap-2">
        <Checkbox
          id="auto-approve"
          checked={data.autoApprove}
          disabled={!data.local || save.isPending}
          onCheckedChange={(v) => save.mutate({ autoApprove: v === true })}
        />
        <Label htmlFor="auto-approve">{t("autoApprove.label")}</Label>
      </div>
      <p className="text-xs text-muted-foreground">{t("autoApprove.hint")}</p>
      {data.autoApprove && (
        <p role="alert" className="text-xs text-amber-700 dark:text-amber-400">
          {t("autoApprove.warning")}
        </p>
      )}
    </div>
  );
}
