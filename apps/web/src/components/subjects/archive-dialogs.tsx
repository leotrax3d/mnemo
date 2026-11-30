import { useMutation } from "@tanstack/react-query";
import { useId, useState } from "react";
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
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { t } from "@/i18n";
import { ApiError, qk, queryClient } from "@/lib/api";
import {
  canReplaceArchiveRow,
  downloadArchive,
  importArchive,
  importPluginArchive,
  previewArchive,
  previewPluginArchive,
  type ArchiveAction,
  type ArchivePreview,
  type ArchivePreviewRow,
  type PluginArchivePreviewRow,
} from "@/lib/archive";
import { typeLabel } from "@/lib/objects";

export function ArchiveExportDialog({
  path,
  title,
  close,
  plugin = false,
  subject = false,
}: {
  path: string;
  title: string;
  close(): void;
  /** Plugin data can't be inspected by Mnemo, so export always needs explicit consent. */
  plugin?: boolean;
  /** Subject archives can add installed plugin data after a second explicit opt-in. */
  subject?: boolean;
}) {
  const [withSources, setWithSources] = useState(false);
  const [withPlugins, setWithPlugins] = useState(false);
  const consent = useId();
  const pluginConsent = useId();
  const request = useMutation({
    mutationFn: () => downloadArchive(path, title, withSources, withSources && withPlugins),
    onSuccess: close,
  });
  return (
    <Dialog open onOpenChange={(open) => !open && !request.isPending && close()}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t("archive.exportTitle", { title })}</DialogTitle>
          <DialogDescription>
            {t(plugin ? "archive.pluginExportBody" : "archive.exportBody")}
          </DialogDescription>
        </DialogHeader>
        <div className="flex items-start gap-3 rounded-md border p-3">
          <Checkbox
            id={consent}
            checked={withSources}
            disabled={request.isPending}
            onCheckedChange={(value) => setWithSources(value === true)}
          />
          <div className="space-y-1">
            <Label htmlFor={consent}>
              {t(plugin ? "archive.pluginConsent" : "archive.includeSources")}
            </Label>
            <p className="text-sm text-muted-foreground">{t("archive.sourceRights")}</p>
          </div>
        </div>
        {subject && (
          <div className="flex items-start gap-3 rounded-md border p-3">
            <Checkbox
              id={pluginConsent}
              checked={withSources && withPlugins}
              disabled={request.isPending || !withSources}
              onCheckedChange={(value) => setWithPlugins(value === true)}
            />
            <div className="space-y-1">
              <Label htmlFor={pluginConsent}>{t("archive.includePluginData")}</Label>
              <p className="text-sm text-muted-foreground">{t("archive.includePluginDataHint")}</p>
            </div>
          </div>
        )}
        {request.error && (
          <p role="alert" className="text-sm text-destructive">
            {request.error.message}
          </p>
        )}
        <DialogFooter>
          <Button variant="outline" onClick={close} disabled={request.isPending}>
            {t("common.cancel")}
          </Button>
          <Button
            onClick={() => request.mutate()}
            disabled={request.isPending || (plugin && !withSources)}
          >
            {t(request.isPending ? "archive.exporting" : "archive.download")}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const ACTIONS = ["duplicate", "replace", "skip"] as const;

function ArchiveConflict({
  row,
  choice,
  change,
  disabled,
  allowReplace,
}: {
  row: ArchivePreviewRow | PluginArchivePreviewRow;
  choice?: ArchiveAction;
  change(action: ArchiveAction): void;
  disabled: boolean;
  allowReplace: boolean;
}) {
  const prefix = useId();
  return (
    <RadioGroup
      aria-label={t("archive.choiceFor", { title: row.title })}
      value={choice ?? ""}
      disabled={disabled}
      onValueChange={(value) => {
        const action = ACTIONS.find((action) => action === value);
        if (action) change(action);
      }}
      className="flex flex-wrap gap-1"
    >
      {ACTIONS.filter(
        (action) =>
          action !== "replace" || (allowReplace && !("plugin" in row) && canReplaceArchiveRow(row)),
      ).map((action) => (
        <div key={action} className="flex items-center gap-2 rounded-md px-2">
          <RadioGroupItem id={`${prefix}-${action}`} value={action} />
          <Label
            className="min-h-9 cursor-pointer py-1 pointer-coarse:min-h-11"
            htmlFor={`${prefix}-${action}`}
          >
            {t(`archive.${action}`)}
          </Label>
        </div>
      ))}
    </RadioGroup>
  );
}

export function ArchiveImportDialog({
  subjectId,
  title,
  close,
  plugin,
}: {
  subjectId: string;
  title: string;
  close(): void;
  /** Import a single plugin object. Requires consent first, and never offers Replace. */
  plugin?: { onImported(): Promise<unknown> };
}) {
  const [file, setFile] = useState<File>();
  const [preview, setPreview] = useState<ArchivePreview>();
  const [actions, setActions] = useState<ReadonlyMap<string, ArchiveAction>>(new Map());
  const [withSources, setWithSources] = useState(false);
  const [pluginConsent, setPluginConsent] = useState(false);
  const sourcesInput = useId();
  const consentInput = useId();
  const fileInput = useId();
  const inspect = useMutation({
    mutationFn: ({ next, include }: { next: File; include: boolean }) =>
      plugin ? previewPluginArchive(subjectId, next) : previewArchive(subjectId, next, include),
    onSuccess: setPreview,
  });
  const commit = useMutation({
    mutationFn: ({ file, preview }: { file: File; preview: ArchivePreview }) =>
      plugin
        ? importPluginArchive(subjectId, file, preview, actions)
        : importArchive(subjectId, file, preview, actions, withSources),
    onSuccess: async (result) => {
      if (plugin) {
        await plugin.onImported();
        return;
      }
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: qk.objects(subjectId) }),
        queryClient.invalidateQueries({ queryKey: qk.overview }),
        ...result.objects
          .filter(({ status }) => status !== "skipped" && status !== "identical")
          .map(({ id }) => queryClient.invalidateQueries({ queryKey: qk.object(subjectId, id) })),
      ]);
    },
  });
  const busy = inspect.isPending || commit.isPending;
  const inspectFile = (next: File | undefined, include = false) => {
    setFile(next);
    if (next !== file) setPreview(undefined);
    setWithSources(include);
    setActions(new Map());
    inspect.reset();
    commit.reset();
    if (next) inspect.mutate({ next, include });
  };
  const complete = Boolean(commit.data);
  const pluginRows = preview?.pluginObjects ?? [];
  const ready =
    file &&
    preview?.canApply &&
    inspect.isSuccess &&
    preview.objects.length + pluginRows.length > 0 &&
    [...preview.objects, ...pluginRows].every(
      ({ status, id }) => status !== "conflict" || actions.has(id),
    );

  return (
    <Dialog open onOpenChange={(open) => !open && !commit.isPending && close()}>
      <DialogContent className="max-h-[90dvh] overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{t("archive.importTitle", { title })}</DialogTitle>
          <DialogDescription>
            {t(plugin ? "archive.pluginImportBody" : "archive.importBody")}
          </DialogDescription>
        </DialogHeader>
        {complete ? (
          <p role="status">
            {t("archive.importDone", {
              changed:
                commit.data?.objects.filter(
                  ({ status }) =>
                    status === "created" || status === "replaced" || status === "duplicated",
                ).length ?? 0,
            })}
          </p>
        ) : (
          <>
            {plugin && (
              <div className="flex items-start gap-3 rounded-md border p-3">
                <Checkbox
                  id={consentInput}
                  checked={pluginConsent}
                  disabled={busy || Boolean(file)}
                  onCheckedChange={(value) => setPluginConsent(value === true)}
                />
                <Label htmlFor={consentInput}>{t("archive.pluginImportConsent")}</Label>
              </div>
            )}
            <div className="grid gap-2">
              <Label htmlFor={fileInput}>{t("archive.pickFile")}</Label>
              <Input
                id={fileInput}
                type="file"
                accept=".mnemo,application/vnd.mnemo+zip"
                disabled={busy || (plugin !== undefined && !pluginConsent)}
                onChange={(event) => inspectFile(event.target.files?.[0])}
              />
            </div>
            {inspect.isPending && (
              <p role="status" className="text-sm">
                {t("archive.inspecting")}
              </p>
            )}
            {preview && (
              <section aria-label={t("archive.preview")} className="min-w-0 space-y-2">
                <h3 className="truncate text-sm">{preview.manifest.title}</h3>
                {preview.sourceMaterialAvailable && (
                  <div className="flex items-start gap-2">
                    <Checkbox
                      id={sourcesInput}
                      checked={withSources}
                      disabled={busy}
                      onCheckedChange={(checked) => inspectFile(file, checked === true)}
                    />
                    <Label htmlFor={sourcesInput}>
                      {t(
                        pluginRows.length
                          ? "archive.includeSourcesAndPlugins"
                          : "archive.includeSources",
                      )}
                    </Label>
                  </div>
                )}
                {!preview.canApply && (
                  <p className="rounded-md border p-3 text-sm" role="alert">
                    {t(
                      pluginRows.length
                        ? "archive.pluginDataNeedsConsent"
                        : "archive.sourceImportUnavailable",
                    )}
                  </p>
                )}
                {preview.manifest.omittedAssets.length > 0 && (
                  <p className="text-sm text-muted-foreground">
                    {t("archive.omittedAssets", { count: preview.manifest.omittedAssets.length })}
                  </p>
                )}
                {!preview.objects.length && !pluginRows.length && (
                  <p className="text-sm text-muted-foreground">{t("archive.empty")}</p>
                )}
                <ul
                  className="max-h-[35dvh] space-y-2 overflow-y-auto p-0.5"
                  aria-label={t("archive.objects")}
                >
                  {preview.objects.map((row) => (
                    <li key={row.id} className="space-y-2 rounded-md border p-2">
                      <div className="flex min-w-0 flex-wrap justify-between gap-x-2 text-sm">
                        <span className="min-w-0 font-medium break-words">{row.title}</span>
                        <span className="text-muted-foreground">
                          {plugin ? row.type : typeLabel(row.type)} ·{" "}
                          {t(`archive.status.${row.status}`)}
                        </span>
                      </div>
                      {row.status === "conflict" && row.existing && (
                        <p className="text-xs break-words text-muted-foreground">
                          {t("archive.existing", { title: row.existing.title })}
                        </p>
                      )}
                      {row.status === "conflict" && preview.canApply && inspect.isSuccess && (
                        <ArchiveConflict
                          row={row}
                          choice={actions.get(row.id)}
                          disabled={busy}
                          allowReplace={!plugin}
                          change={(action) =>
                            setActions((prev) => new Map(prev).set(row.id, action))
                          }
                        />
                      )}
                    </li>
                  ))}
                  {pluginRows.map((row) => (
                    <li key={row.id} className="space-y-2 rounded-md border p-2">
                      <div className="flex min-w-0 flex-wrap justify-between gap-x-2 text-sm">
                        <span className="min-w-0 font-medium break-words">{row.title}</span>
                        <span className="min-w-0 break-words text-muted-foreground">
                          {t("archive.pluginRow", { plugin: row.type, version: row.version })} ·{" "}
                          {t(`archive.status.${row.status}`)}
                        </span>
                      </div>
                      {row.status === "conflict" && row.existing && (
                        <p className="text-xs break-words text-muted-foreground">
                          {t("archive.existing", { title: row.existing.title })}
                        </p>
                      )}
                      {row.status === "conflict" && preview.canApply && inspect.isSuccess && (
                        <ArchiveConflict
                          row={row}
                          choice={actions.get(row.id)}
                          disabled={busy}
                          allowReplace={false}
                          change={(action) =>
                            setActions((prev) => new Map(prev).set(row.id, action))
                          }
                        />
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            )}
            {(inspect.error ?? commit.error) && (
              <p role="alert" className="text-sm text-destructive">
                {(inspect.error ?? commit.error)?.message}
              </p>
            )}
            {commit.error instanceof ApiError && commit.error.status === 409 && file && (
              <Button variant="outline" onClick={() => inspectFile(file, withSources)}>
                {t("archive.refresh")}
              </Button>
            )}
          </>
        )}
        <DialogFooter>
          <Button variant="outline" disabled={commit.isPending} onClick={close}>
            {t(complete ? "common.close" : "common.cancel")}
          </Button>
          {!complete && (
            <Button
              disabled={!ready || busy}
              onClick={() => file && preview && commit.mutate({ file, preview })}
            >
              {t(commit.isPending ? "archive.importing" : "archive.apply")}
            </Button>
          )}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
