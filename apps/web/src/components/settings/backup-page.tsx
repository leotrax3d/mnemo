import type { BackupOverview, BackupSettings } from "@mnemo/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Archive, Download, RotateCcw } from "lucide-react";
import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { api, queryClient } from "@/lib/api";

const BACKUPS_KEY = ["backups"] as const;

export function BackupPage() {
  const overview = useQuery({
    queryKey: BACKUPS_KEY,
    queryFn: () => api<BackupOverview>("GET", "/backups"),
  });
  const create = useMutation({
    mutationFn: () => api("POST", "/backups", {}),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BACKUPS_KEY }),
  });
  const restore = useMutation({
    mutationFn: (id: string) =>
      api<{ destination: string }>("POST", `/backups/${encodeURIComponent(id)}/restore`, {}),
  });
  const save = useMutation({
    mutationFn: (settings: Omit<BackupSettings, "directory"> & { directory: string | null }) =>
      api<BackupSettings>("PUT", "/backups/settings", settings),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: BACKUPS_KEY }),
  });
  const pending = create.isPending || restore.isPending || save.isPending;
  const error = overview.error ?? create.error ?? restore.error ?? save.error;
  const settings = overview.data?.local ? overview.data.settings : null;
  const dateFormat = new Intl.DateTimeFormat(undefined, {
    dateStyle: "medium",
    timeStyle: "short",
  });

  return (
    <section aria-labelledby="backups-heading" className="space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="space-y-1">
          <h2 id="backups-heading" className="text-base font-semibold">
            {t("backup.title")}
          </h2>
          <p className="text-sm text-muted-foreground">
            {t(overview.data?.local === false ? "backup.localOnly" : "backup.intro")}
          </p>
        </div>
        {settings && (
          <Button
            className="pointer-coarse:h-11"
            disabled={pending}
            onClick={() => create.mutate()}
          >
            <Archive />
            {create.isPending ? t("backup.creating") : t("backup.create")}
          </Button>
        )}
      </div>
      {overview.isPending && <Skeleton className="h-36 w-full" />}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error.message}
        </p>
      )}
      {create.isSuccess && (
        <p role="status" className="text-sm">
          {t("backup.saved")}
        </p>
      )}
      {restore.data && (
        <div role="status" className="space-y-1 rounded-lg border p-3 text-sm">
          <p className="font-medium">{t("backup.restored")}</p>
          <p className="font-mono break-all">{restore.data.destination}</p>
          <p className="text-muted-foreground">{t("backup.switchFolder")}</p>
        </div>
      )}
      {settings && overview.data?.local && (
        <>
          <div className="space-y-2">
            <h3 className="text-sm font-medium">{t("backup.snapshots")}</h3>
            {overview.data.snapshots.length === 0 ? (
              <p className="rounded-lg border p-3 text-sm text-muted-foreground">
                {t("backup.empty")}
              </p>
            ) : (
              <ul className="divide-y rounded-lg border">
                {overview.data.snapshots.map((snapshot) => (
                  <li
                    key={snapshot.id}
                    className="flex flex-wrap items-center justify-between gap-2 p-3"
                  >
                    <div className="space-y-0.5 text-sm">
                      <time className="block font-medium" dateTime={snapshot.createdAt}>
                        {dateFormat.format(new Date(snapshot.createdAt))}
                      </time>
                      <p className="text-muted-foreground">
                        {t(`backup.reason.${snapshot.reason}`)}
                      </p>
                    </div>
                    <Button
                      variant="outline"
                      size="sm"
                      className="pointer-coarse:h-11"
                      disabled={pending}
                      aria-label={t("backup.restoreNamed", {
                        date: dateFormat.format(new Date(snapshot.createdAt)),
                      })}
                      onClick={() => restore.mutate(snapshot.id)}
                    >
                      <Download />
                      {restore.isPending && restore.variables === snapshot.id
                        ? t("backup.restoring")
                        : t("backup.restore")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>
          <BackupSettingsForm
            key={JSON.stringify(settings)}
            settings={settings}
            pending={pending}
            onSave={(next) => save.mutate(next)}
          />
        </>
      )}
    </section>
  );
}

function BackupSettingsForm({
  settings,
  pending,
  onSave,
}: {
  settings: BackupSettings;
  pending: boolean;
  onSave: (settings: Omit<BackupSettings, "directory"> & { directory: string | null }) => void;
}) {
  const [directory, setDirectory] = useState(settings.directory);
  const [daily, setDaily] = useState(String(settings.daily));
  const [weekly, setWeekly] = useState(String(settings.weekly));
  const changed =
    directory.trim() !== settings.directory ||
    daily !== String(settings.daily) ||
    weekly !== String(settings.weekly);

  function submit(event: FormEvent) {
    event.preventDefault();
    onSave({ directory: directory.trim() || null, daily: Number(daily), weekly: Number(weekly) });
  }

  return (
    <form className="space-y-3 rounded-lg border p-3" onSubmit={submit}>
      <h3 className="text-sm font-medium">{t("backup.settings")}</h3>
      <div className="space-y-1">
        <Label htmlFor="backup-folder">{t("backup.folder")}</Label>
        <Input
          id="backup-folder"
          value={directory}
          placeholder={t("backup.defaultFolder")}
          onChange={(event) => setDirectory(event.target.value)}
        />
      </div>
      <div className="grid grid-cols-2 gap-3">
        <div className="space-y-1">
          <Label htmlFor="backup-daily">{t("backup.daily")}</Label>
          <Input
            id="backup-daily"
            type="number"
            min={0}
            step={1}
            required
            value={daily}
            onChange={(event) => setDaily(event.target.value)}
          />
        </div>
        <div className="space-y-1">
          <Label htmlFor="backup-weekly">{t("backup.weekly")}</Label>
          <Input
            id="backup-weekly"
            type="number"
            min={0}
            step={1}
            required
            value={weekly}
            onChange={(event) => setWeekly(event.target.value)}
          />
        </div>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button
          size="sm"
          type="submit"
          className="pointer-coarse:h-11"
          disabled={pending || !changed}
        >
          {t("common.save")}
        </Button>
        <Button
          size="sm"
          type="button"
          variant="ghost"
          className="pointer-coarse:h-11"
          onClick={() => setDirectory("")}
          disabled={pending || directory === ""}
        >
          <RotateCcw />
          {t("backup.useDefault")}
        </Button>
      </div>
    </form>
  );
}
