import type {
  ProviderId,
  ProvidersDto,
  ProviderStatus,
  UpdateProviderSettingsBody,
} from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { CircleCheck, CircleDashed, RefreshCw } from "lucide-react";
import { useState, type FormEvent, type ReactNode } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Skeleton } from "@/components/ui/skeleton";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { BackupPage } from "./backup-page";
import { LanguagePage } from "./language-page";
import { PluginsSettings } from "./plugins";
import { KeyboardPage } from "./keyboard-page";
import { RemotePage } from "./remote-page";
import { AutoApproveToggle, DiagnosticsPage } from "./diagnostics-page";
import { useProviders } from "@/hooks/use-data";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

/** Settings: Providers and Remote access. */
export function SettingsDialog() {
  const open = useUiStore((s) => s.settingsOpen);
  const setOpen = useUiStore((s) => s.setSettingsOpen);
  const page = useUiStore((s) => s.settingsPage);
  const setPage = (p: string) => useUiStore.setState({ settingsPage: p });
  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogContent className="flex max-h-[90dvh] flex-col gap-0 p-0 sm:max-w-2xl">
        <Tabs value={page} onValueChange={setPage} className="flex min-h-0 flex-1 flex-col gap-0">
          <DialogHeader className="space-y-3 border-b px-6 py-4">
            <DialogTitle>{t("settings.title")}</DialogTitle>
            <DialogDescription className="sr-only">{t("providers.intro")}</DialogDescription>
            <TabsList className="h-auto w-fit flex-wrap">
              <TabsTrigger value="providers">{t("settings.providers")}</TabsTrigger>
              <TabsTrigger value="remote">{t("settings.remote")}</TabsTrigger>
              <TabsTrigger value="keyboard">{t("settings.keyboard")}</TabsTrigger>
              <TabsTrigger value="diagnostics">{t("settings.diagnostics")}</TabsTrigger>
              <TabsTrigger value="general">{t("settings.general")}</TabsTrigger>
              <TabsTrigger value="plugins">{t("settings.plugins")}</TabsTrigger>
              <TabsTrigger value="backups">{t("backup.title")}</TabsTrigger>
            </TabsList>
          </DialogHeader>
          <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
            {open && (
              <>
                <TabsContent value="providers" className="space-y-3">
                  <p className="text-[13px] text-muted-foreground">{t("providers.intro")}</p>
                  <ProvidersPage />
                  <AutoApproveToggle />
                </TabsContent>
                <TabsContent value="general">
                  <LanguagePage />
                </TabsContent>
                <TabsContent value="remote">
                  <RemotePage />
                </TabsContent>
                <TabsContent value="keyboard">
                  <KeyboardPage />
                </TabsContent>
                <TabsContent value="backups">
                  <BackupPage />
                </TabsContent>
                <TabsContent value="plugins">
                  <PluginsSettings />
                </TabsContent>
                <TabsContent value="diagnostics">
                  <DiagnosticsPage onOpenSection={setPage} />
                </TabsContent>
              </>
            )}
          </div>
        </Tabs>
      </DialogContent>
    </Dialog>
  );
}

function useSaveSettings() {
  return useMutation({
    mutationFn: (body: UpdateProviderSettingsBody) =>
      api<ProvidersDto>("PUT", "/providers/settings", body),
    onSuccess: (data) => queryClient.setQueryData(qk.providers, data),
    onError: (e) => toast.error(e.message),
  });
}

export function ProvidersPage() {
  const { data, isLoading, error } = useProviders();
  const refresh = useMutation({
    mutationFn: () => api<ProvidersDto>("GET", "/providers?refresh=1"),
    onSuccess: (d) => queryClient.setQueryData(qk.providers, d),
    onError: (e) => toast.error(e.message),
  });
  return (
    <section aria-labelledby="providers-heading" className="space-y-4">
      <div className="flex items-center justify-between gap-2">
        <h2 id="providers-heading" className="text-base">
          {t("providers.title")}
        </h2>
        <Button
          variant="outline"
          size="sm"
          onClick={() => refresh.mutate()}
          disabled={refresh.isPending}
          className="pointer-coarse:h-11"
        >
          <RefreshCw className={cn(refresh.isPending && "motion-safe:animate-spin")} />
          {t("providers.refresh")}
        </Button>
      </div>
      {isLoading && [0, 1, 2].map((i) => <Skeleton key={i} className="h-24 w-full" />)}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error.message}
        </p>
      )}
      {data?.providers.map((p) => (
        <ProviderCard key={p.id} status={p} isDefault={data.defaultProvider === p.id} />
      ))}
    </section>
  );
}

/** Renders `text` with `backticked` parts as code. */
function withCode(text: string): ReactNode[] {
  return text.split(/(`[^`]+`)/).map((part, i) =>
    part.startsWith("`") ? (
      <code key={i} className="rounded bg-muted px-1 py-0.5 font-mono text-[12px] break-all">
        {part.slice(1, -1)}
      </code>
    ) : (
      part
    ),
  );
}

function ProviderCard({ status: p, isDefault }: { status: ProviderStatus; isDefault: boolean }) {
  const save = useSaveSettings();
  const set = (patch: NonNullable<UpdateProviderSettingsBody["providers"]>[ProviderId]) =>
    save.mutateAsync({ providers: { [p.id]: patch } });
  return (
    <article aria-label={p.label} className="space-y-4 rounded-xl border p-4">
      <header className="flex flex-wrap items-start gap-3">
        {p.available ? (
          <CircleCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
        ) : (
          <CircleDashed className="mt-0.5 size-4 shrink-0 text-muted-foreground" aria-hidden />
        )}
        <div className="min-w-0 flex-1">
          <h3 className="flex flex-wrap items-center gap-2 text-sm font-semibold">
            {p.label}
            {p.version && (
              <span className="font-mono text-xs font-normal text-muted-foreground">
                {p.version}
              </span>
            )}
            {isDefault && (
              <Badge variant="secondary" className="font-normal">
                {t("providers.default")}
              </Badge>
            )}
          </h3>
          <p className="text-[13px] text-muted-foreground">
            {p.available ? t("providers.ready") : t("providers.unavailable")}
            {p.note ? ` · ${p.note}` : ""}
          </p>
        </div>
        {!isDefault && (
          <Button
            variant="outline"
            size="sm"
            className="pointer-coarse:h-11"
            disabled={save.isPending}
            onClick={() => save.mutate({ defaultProvider: p.id })}
          >
            {t("providers.makeDefault")}
          </Button>
        )}
      </header>

      {!p.available && (
        <ol className="list-decimal space-y-1 pl-9 text-[13px] leading-relaxed text-muted-foreground">
          {p.setup.map((s) => (
            <li key={s}>{withCode(s)}</li>
          ))}
        </ol>
      )}

      <div className="grid gap-3 pl-7 sm:grid-cols-2">
        <TextSetting
          key={`model:${p.model ?? ""}`}
          id={`${p.id}-model`}
          label={t("providers.model")}
          value={p.model ?? ""}
          placeholder={p.models[0] ?? t("chat.defaultModel")}
          suggestions={p.models}
          onSave={(v) => set({ model: v || null })}
        />
        {p.kind === "api-key" && (
          <SecretSetting
            id={`${p.id}-key`}
            label={t("providers.apiKey")}
            hasValue={p.hasKey ?? false}
            onSave={(v) => set({ apiKey: v })}
          />
        )}
        {p.host !== undefined && (
          <TextSetting
            key={`host:${p.host}`}
            id={`${p.id}-host`}
            label={t("providers.host")}
            value={p.host}
            onSave={(v) => set({ host: v || null })}
          />
        )}
        {p.baseUrl !== undefined && (
          <TextSetting
            key={`base:${p.baseUrl}`}
            id={`${p.id}-base`}
            label={t("providers.baseUrl")}
            value={p.baseUrl}
            onSave={(v) => set({ baseUrl: v || null })}
          />
        )}
      </div>
    </article>
  );
}

function TextSetting({
  id,
  label,
  value,
  placeholder,
  suggestions,
  onSave,
}: {
  id: string;
  label: string;
  value: string;
  placeholder?: string;
  suggestions?: string[];
  onSave: (v: string) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState(value);
  const dirty = draft.trim() !== value;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (dirty) void onSave(draft.trim()).catch(() => undefined);
  };
  return (
    <form onSubmit={submit} className="grid gap-1.5">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          value={draft}
          placeholder={placeholder}
          list={suggestions?.length ? `${id}-list` : undefined}
          onChange={(e) => setDraft(e.target.value)}
          className="pointer-coarse:h-11"
        />
        {suggestions && suggestions.length > 0 && (
          <datalist id={`${id}-list`}>
            {suggestions.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        )}
        {dirty && (
          <Button type="submit" variant="outline" className="pointer-coarse:h-11">
            {t("common.save")}
          </Button>
        )}
      </div>
    </form>
  );
}

/** API key field: the saved key is never shown or sent back, only "saved / not saved". */
function SecretSetting({
  id,
  label,
  hasValue,
  onSave,
}: {
  id: string;
  label: string;
  hasValue: boolean;
  onSave: (v: string | null) => Promise<unknown>;
}) {
  const [draft, setDraft] = useState("");
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.trim())
      void onSave(draft.trim()).then(
        () => setDraft(""),
        () => undefined,
      );
  };
  return (
    <form onSubmit={submit} className="grid gap-1.5">
      <label htmlFor={id} className="text-xs font-medium">
        {label}
      </label>
      <div className="flex gap-2">
        <Input
          id={id}
          type="password"
          autoComplete="off"
          value={draft}
          placeholder={hasValue ? t("providers.keySaved") : t("providers.keyPlaceholder")}
          onChange={(e) => setDraft(e.target.value)}
          className="pointer-coarse:h-11"
        />
        {draft.trim() ? (
          <Button type="submit" variant="outline" className="pointer-coarse:h-11">
            {t("common.save")}
          </Button>
        ) : (
          hasValue && (
            <Button
              type="button"
              variant="outline"
              className="pointer-coarse:h-11"
              onClick={() => void onSave(null)}
            >
              {t("providers.removeKey")}
            </Button>
          )
        )}
      </div>
    </form>
  );
}
