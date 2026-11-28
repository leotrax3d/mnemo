import {
  MIN_PASSWORD,
  SETUP_STEPS,
  WORKSPACE_COLORS,
  type ConnectionTest,
  type ProviderId,
  type ProvidersDto,
  type ProviderStatus,
  type RemoteSettingsDto,
  type SetupStep,
  type SetupTask,
  type WorkspaceColor,
  type WorkspaceDto,
} from "@mnemo/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import {
  BookOpen,
  CircleCheck,
  CircleDashed,
  FolderOpen,
  Layers,
  MessageSquare,
  Pause,
  Play,
  ShieldCheck,
} from "lucide-react";
import { useEffect, useState, type ReactNode } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { SubjectForm } from "@/components/subjects/subject-form";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Progress } from "@/components/ui/progress";
import { RadioGroup, RadioGroupItem } from "@/components/ui/radio-group";
import { Skeleton } from "@/components/ui/skeleton";
import { useProviders } from "@/hooks/use-data";
import { useSubjectStructure } from "@/hooks/use-subjects";
import { t, type MessageKey } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { WorkspaceTile } from "@/components/workspace-tile";
import {
  nextStep,
  phoneUrl,
  recommendProvider,
  setupProgress,
  stepIndex,
  useAutoAdvance,
  useSaveSetup,
  useSetupStatus,
  useSetupTask,
} from "@/lib/setup";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";
import { QrCode } from "./qr-code";

/** Opens the wizard on first start (until finished or skipped). */
export function SetupAutoOpen() {
  const { data } = useSetupStatus();
  const setOpen = useUiStore((s) => s.setSetupOpen);
  useEffect(() => {
    if (data && !data.completed && data.local) setOpen(true);
  }, [data, setOpen]);
  return null;
}

/** First-run setup: seven skippable steps with a progress bar; re-open from Settings. */
export function SetupWizard() {
  const open = useUiStore((s) => s.setupOpen);
  const setOpen = useUiStore((s) => s.setSetupOpen);
  const [step, setStep] = useState<SetupStep>("welcome");
  const save = useSaveSetup();
  const subjects = useSubjectStructure();
  const label = (value: SetupStep) =>
    value === "workspace" && subjects.data ? t("subjects.one") : t(`setup.step.${value}`);
  const close = () => {
    save.mutate({ completed: true });
    setOpen(false);
    setStep("welcome");
  };
  const last = step === "done";
  return (
    <Dialog open={open} onOpenChange={(o) => (o ? setOpen(true) : close())}>
      <DialogContent className="flex max-h-[92dvh] flex-col gap-0 p-0 sm:max-w-xl">
        <DialogHeader className="space-y-3 border-b px-6 py-4">
          <div className="flex items-center justify-between gap-3 pr-8">
            <DialogTitle>{t("setup.title")}</DialogTitle>
            <span className="text-xs text-muted-foreground tabular-nums">
              {t("setup.stepOf", { n: stepIndex(step) + 1, total: SETUP_STEPS.length })}
            </span>
          </div>
          <DialogDescription className="sr-only">{t("setup.welcome.body")}</DialogDescription>
          <Progress value={setupProgress(step)} aria-label={label(step)} />
          <ol className="hidden gap-3 text-[11px] text-muted-foreground sm:flex">
            {SETUP_STEPS.map((s) => (
              <li key={s} className={cn(s === step && "font-medium text-foreground")}>
                {label(s)}
              </li>
            ))}
          </ol>
        </DialogHeader>
        <div className="min-h-0 flex-1 overflow-y-auto px-6 py-5">
          {step === "welcome" && <WelcomeStep />}
          {step === "data" && <DataStep />}
          {step === "agents" && <AgentsStep />}
          {step === "default" && <DefaultStep />}
          {step === "phone" && <PhoneStep />}
          {step === "workspace" && <WorkspaceStep onDone={() => setStep("done")} />}
          {step === "done" && <TourStep />}
        </div>
        <div className="flex items-center justify-between gap-2 border-t px-6 py-3">
          <Button variant="ghost" size="sm" onClick={close}>
            {last ? t("common.close") : t("setup.skip")}
          </Button>
          <div className="flex gap-2">
            {step !== "welcome" && (
              <Button variant="outline" size="sm" onClick={() => setStep(nextStep(step, -1))}>
                {t("setup.back")}
              </Button>
            )}
            {last ? (
              <Button size="sm" onClick={close}>
                {t("setup.finish")}
              </Button>
            ) : (
              <Button size="sm" onClick={() => setStep(nextStep(step, 1))}>
                {t("setup.next")}
              </Button>
            )}
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function StepHeading({ title, body }: { title: string; body: string }) {
  return (
    <div className="mb-4 space-y-1">
      <h2 className="text-base font-medium">{title}</h2>
      <p className="text-[13px] text-muted-foreground">{body}</p>
    </div>
  );
}

function ErrorText({ children }: { children: ReactNode }) {
  return (
    <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">
      {children}
    </p>
  );
}

/* ------------------------------------------------------------------ 1 welcome */

function WelcomeStep() {
  return (
    <div className="space-y-4">
      <StepHeading title={t("setup.welcome.heading")} body={t("setup.welcome.body")} />
      <div className="flex gap-3 rounded-xl border p-4 text-[13px]">
        <ShieldCheck className="mt-0.5 size-4 shrink-0 text-emerald-600" aria-hidden />
        <p>{t("setup.welcome.local")}</p>
      </div>
    </div>
  );
}

/* ------------------------------------------------------------------ 2 data */

function DataStep() {
  const { data, isLoading, error } = useSetupStatus();
  const save = useSaveSetup();
  const [dir, setDir] = useState<string | null>(null);
  const value = dir ?? data?.nextDataRoot ?? "";
  return (
    <div className="space-y-4">
      <StepHeading title={t("setup.data.heading")} body={t("setup.data.body")} />
      {isLoading && <Skeleton className="h-24 w-full" />}
      {error && <ErrorText>{error.message}</ErrorText>}
      {data && (
        <div className="space-y-3">
          <p className="flex items-center gap-2 text-[13px]">
            <FolderOpen className="size-4 text-muted-foreground" aria-hidden />
            <span className="text-muted-foreground">{t("setup.data.current")}:</span>
            <code className="truncate">{data.dataRoot}</code>
          </p>
          {data.dataRootFromEnv ? (
            <p className="text-[13px] text-muted-foreground">{t("setup.data.fromEnv")}</p>
          ) : !data.local ? (
            <p className="text-[13px] text-muted-foreground">{t("setup.data.remoteOnly")}</p>
          ) : (
            <form
              className="space-y-2"
              onSubmit={(e) => {
                e.preventDefault();
                save.mutate({ dataDir: value });
              }}
            >
              <Label htmlFor="setup-dir">{t("setup.data.label")}</Label>
              <Input id="setup-dir" value={value} onChange={(e) => setDir(e.target.value)} />
              <div className="flex flex-wrap gap-2">
                <Button type="submit" size="sm" disabled={!value.trim() || save.isPending}>
                  {t("setup.data.save")}
                </Button>
                {value !== data.suggestedDataRoot && (
                  <Button
                    type="button"
                    size="sm"
                    variant="outline"
                    onClick={() => setDir(data.suggestedDataRoot)}
                  >
                    {t("setup.data.useSuggested")}
                  </Button>
                )}
              </div>
              {save.error && <ErrorText>{save.error.message}</ErrorText>}
              {data.restartNeeded && (
                <p className="text-[13px] text-amber-700 dark:text-amber-400">
                  {t("setup.data.saved")}
                </p>
              )}
            </form>
          )}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ 3 agents */

const OLLAMA_DOWNLOAD = "https://ollama.com/download";

function AgentsStep() {
  const { data, isLoading, error } = useProviders();
  const refresh = useMutation({
    mutationFn: () => api<ProvidersDto>("GET", "/providers?refresh=1"),
    onSuccess: (d) => queryClient.setQueryData(qk.providers, d),
    onError: (e) => toast.error(e.message),
  });
  const ready = data?.providers.some((p) => p.available && (p.kind !== "api-key" || p.hasKey));
  return (
    <div className="space-y-4">
      <StepHeading title={t("setup.agents.heading")} body={t("setup.agents.body")} />
      {isLoading && <Skeleton className="h-48 w-full" />}
      {error && <ErrorText>{error.message}</ErrorText>}
      {data && (
        <>
          <ul className="space-y-2">
            {data.providers.map((p) => (
              <AgentCard key={p.id} p={p} onChanged={() => refresh.mutate()} />
            ))}
          </ul>
          <div className="flex items-center justify-between gap-2">
            {!ready && (
              <p className="text-[13px] text-muted-foreground">{t("setup.agents.none")}</p>
            )}
            <Button
              size="sm"
              variant="outline"
              className="ml-auto"
              disabled={refresh.isPending}
              onClick={() => refresh.mutate()}
            >
              {t("setup.agents.recheck")}
            </Button>
          </div>
        </>
      )}
    </div>
  );
}

function useTaskRunner(onDone: () => void) {
  const [taskId, setTaskId] = useState<string | null>(null);
  const task = useSetupTask(taskId);
  const status = task.data?.status;
  useEffect(() => {
    if (status === "done") onDone();
    if (status === "error" && task.data?.error) toast.error(task.data.error);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [status]);
  return { task: task.data, start: (t: SetupTask) => setTaskId(t.id) };
}

function AgentCard({ p, onChanged }: { p: ProviderStatus; onChanged: () => void }) {
  const setup = useSetupStatus().data;
  const local = setup?.local ?? false;
  const isCli = p.id === "claude-code" || p.id === "codex";
  const ready = p.available && (p.kind !== "api-key" || p.hasKey === true);
  const runner = useTaskRunner(onChanged);
  const [loginNote, setLoginNote] = useState<string | null>(null);
  const [test, setTest] = useState<ConnectionTest | null>(null);
  const install = useMutation({
    mutationFn: () => api<SetupTask>("POST", "/setup/install", { provider: p.id }),
    onSuccess: runner.start,
    onError: (e) => toast.error(e.message),
  });
  const pull = useMutation({
    mutationFn: (model: string) => api<SetupTask>("POST", "/setup/ollama-pull", { model }),
    onSuccess: runner.start,
    onError: (e) => toast.error(e.message),
  });
  const login = useMutation({
    mutationFn: () =>
      api<{ opened: boolean; command: string }>("POST", "/setup/login", { provider: p.id }),
    onSuccess: (r) =>
      setLoginNote(
        r.opened
          ? t("setup.agents.loginOpened")
          : t("setup.agents.loginManual", { command: r.command }),
      ),
    onError: (e) => toast.error(e.message),
  });
  const runTest = useMutation({
    mutationFn: () => api<ConnectionTest>("POST", "/setup/test", { provider: p.id }),
    onSuccess: setTest,
    onError: (e) => toast.error(e.message),
  });
  const notInstalled = isCli && /not found/i.test(p.note ?? "");
  const running = runner.task?.status === "running";
  const model = setup?.recommendedOllamaModel ?? "qwen3:8b";

  return (
    <li className="space-y-2 rounded-xl border p-3" data-testid={`agent-${p.id}`}>
      <div className="flex items-center gap-2">
        {ready ? (
          <CircleCheck className="size-4 text-emerald-600" aria-hidden />
        ) : (
          <CircleDashed className="size-4 text-muted-foreground" aria-hidden />
        )}
        <span className="text-sm font-medium">{p.label}</span>
        {p.version && <span className="text-xs text-muted-foreground">{p.version}</span>}
        <Badge variant={ready ? "secondary" : "outline"} className="ml-auto">
          {ready ? t("setup.agents.ready") : t("setup.agents.notReady")}
        </Badge>
      </div>
      {p.note && <p className="text-xs text-muted-foreground">{p.note}</p>}
      <div className="flex flex-wrap gap-2">
        {isCli && notInstalled && local && (
          <Button
            size="sm"
            disabled={running || install.isPending}
            onClick={() => install.mutate()}
          >
            {running ? t("setup.agents.installing") : t("setup.agents.install")}
          </Button>
        )}
        {isCli && !notInstalled && !p.available && local && (
          <Button size="sm" onClick={() => login.mutate()}>
            {t("setup.agents.login")}
          </Button>
        )}
        {p.id === "ollama" && !p.available && (
          <Button size="sm" variant="outline" asChild>
            <a href={OLLAMA_DOWNLOAD} target="_blank" rel="noreferrer">
              {t("setup.agents.ollamaGet")}
            </a>
          </Button>
        )}
        {p.id === "ollama" && p.available && local && !p.models.includes(model) && (
          <Button size="sm" disabled={running} onClick={() => pull.mutate(model)}>
            {running ? t("setup.agents.pulling", { model }) : t("setup.agents.pull", { model })}
          </Button>
        )}
        {ready && (
          <Button
            size="sm"
            variant="outline"
            disabled={runTest.isPending}
            onClick={() => runTest.mutate()}
          >
            {runTest.isPending ? t("setup.agents.testing") : t("setup.agents.test")}
          </Button>
        )}
      </div>
      {p.kind === "api-key" && !p.hasKey && (
        <p className="text-xs text-muted-foreground">{t("setup.agents.apiKeyHint")}</p>
      )}
      {runner.task && runner.task.status === "running" && (
        <div className="space-y-1">
          <Progress value={(runner.task.progress ?? 0) * 100} aria-label={runner.task.label} />
          <p className="truncate font-mono text-[11px] text-muted-foreground">
            {runner.task.log[runner.task.log.length - 1] ?? runner.task.label}
          </p>
        </div>
      )}
      {loginNote && <p className="text-xs">{loginNote}</p>}
      {test && (
        <p
          role="status"
          className={cn(
            "text-xs",
            test.ok ? "text-emerald-700 dark:text-emerald-400" : "text-red-600 dark:text-red-400",
          )}
        >
          {test.message} ({Math.round(test.ms / 100) / 10}s)
        </p>
      )}
    </li>
  );
}

/* ------------------------------------------------------------------ 4 default */

function DefaultStep() {
  const { data, isLoading } = useProviders();
  const saveProv = useMutation({
    mutationFn: (body: {
      defaultProvider?: ProviderId;
      providers?: Record<string, { model: string }>;
    }) => api<ProvidersDto>("PUT", "/providers/settings", body),
    onSuccess: (d) => queryClient.setQueryData(qk.providers, d),
    onError: (e) => toast.error(e.message),
  });
  const recommended = data ? recommendProvider(data.providers) : null;
  const current = data?.providers.find((p) => p.id === data.defaultProvider);
  const [model, setModel] = useState<string | null>(null);
  return (
    <div className="space-y-4">
      <StepHeading title={t("setup.default.heading")} body={t("setup.default.body")} />
      {isLoading && <Skeleton className="h-40 w-full" />}
      {data && (
        <>
          <RadioGroup
            value={data.defaultProvider}
            onValueChange={(v) => saveProv.mutate({ defaultProvider: v as ProviderId })}
            className="gap-2"
          >
            {data.providers.map((p) => {
              const ready = p.available && (p.kind !== "api-key" || p.hasKey === true);
              return (
                <Label
                  key={p.id}
                  htmlFor={`def-${p.id}`}
                  className="flex cursor-pointer items-start gap-3 rounded-xl border p-3 font-normal"
                >
                  <RadioGroupItem id={`def-${p.id}`} value={p.id} className="mt-0.5" />
                  <span className="space-y-0.5">
                    <span className="flex items-center gap-2 text-sm font-medium">
                      {p.label}
                      {p.id === recommended && <Badge>{t("setup.default.recommended")}</Badge>}
                      {!ready && (
                        <span className="text-xs font-normal text-muted-foreground">
                          {t("setup.default.unavailable")}
                        </span>
                      )}
                    </span>
                    <span className="block text-xs text-muted-foreground">
                      {t(`setup.default.why.${p.id}` as MessageKey)}
                    </span>
                  </span>
                </Label>
              );
            })}
          </RadioGroup>
          {current && current.models.length > 0 && (
            <form
              className="flex items-end gap-2"
              onSubmit={(e) => {
                e.preventDefault();
                if (model?.trim())
                  saveProv.mutate({ providers: { [current.id]: { model: model.trim() } } });
              }}
            >
              <div className="flex-1 space-y-1">
                <Label htmlFor="def-model">{t("setup.default.model")}</Label>
                <Input
                  id="def-model"
                  list="def-models"
                  value={model ?? current.model ?? ""}
                  onChange={(e) => setModel(e.target.value)}
                />
                <datalist id="def-models">
                  {current.models.map((m) => (
                    <option key={m} value={m} />
                  ))}
                </datalist>
              </div>
              <Button type="submit" size="sm" variant="outline">
                {t("common.save")}
              </Button>
            </form>
          )}
        </>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ 5 phone */

function PhoneStep() {
  const { data, isLoading, error } = useQuery({
    queryKey: qk.remote,
    queryFn: () => api<RemoteSettingsDto>("GET", "/remote"),
  });
  const [password, setPassword] = useState("");
  const save = useMutation({
    mutationFn: (body: { enabled?: boolean; password?: string }) =>
      api<RemoteSettingsDto>("PUT", "/remote", body),
    onSuccess: (d) => {
      queryClient.setQueryData(qk.remote, d);
      setPassword("");
    },
    onError: (e) => toast.error(e.message),
  });
  const url = data ? phoneUrl(data.urls) : null;
  return (
    <div className="space-y-4">
      <StepHeading title={t("setup.phone.heading")} body={t("setup.phone.body")} />
      {isLoading && <Skeleton className="h-32 w-full" />}
      {error && <ErrorText>{error.message}</ErrorText>}
      {data && (
        <div className="space-y-4">
          <form
            className="space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate({ enabled: true, ...(password ? { password } : {}) });
            }}
          >
            {!data.passwordSet && (
              <>
                <Label htmlFor="phone-pw">{t("setup.phone.password")}</Label>
                <Input
                  id="phone-pw"
                  type="password"
                  autoComplete="new-password"
                  minLength={MIN_PASSWORD}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                />
              </>
            )}
            <div className="flex items-center gap-2">
              <Checkbox
                id="phone-enabled"
                checked={data.enabled}
                disabled={!data.passwordSet && password.length < MIN_PASSWORD}
                onCheckedChange={(v) =>
                  save.mutate({ enabled: v === true, ...(password ? { password } : {}) })
                }
              />
              <Label htmlFor="phone-enabled">{t("setup.phone.enable")}</Label>
            </div>
          </form>
          {data.enabled && data.restartNeeded && (
            <p className="text-[13px] text-amber-700 dark:text-amber-400">
              {t("setup.phone.restart")}
            </p>
          )}
          {data.active &&
            (url ? (
              <div className="flex flex-col items-center gap-2">
                <QrCode value={url} label={url} />
                <p className="text-xs text-muted-foreground">{t("setup.phone.scan")}</p>
                <code className="text-xs">{url}</code>
              </div>
            ) : (
              <p className="text-[13px] text-muted-foreground">{t("setup.phone.noUrl")}</p>
            ))}
        </div>
      )}
    </div>
  );
}

/* ------------------------------------------------------------------ 6 workspace */

function WorkspaceStep({ onDone }: { onDone: () => void }) {
  const { data, error } = useSubjectStructure();
  const setWorkspace = useUiStore((s) => s.setWorkspace);
  if (data === null) return <LegacyWorkspaceStep onDone={onDone} />;
  if (error) return <ErrorText>{error.message}</ErrorText>;
  if (!data) return <Skeleton className="h-40 w-full" />;
  return (
    <>
      <StepHeading title={t("subjects.setupHeading")} body={t("subjects.setupBody")} />
      <SubjectForm
        structure={data}
        onCreated={(subject) => {
          setWorkspace(subject.id);
          toast.success(t("setup.workspace.created", { name: subject.name }));
          onDone();
        }}
      />
    </>
  );
}

function LegacyWorkspaceStep({ onDone }: { onDone: () => void }) {
  const [name, setName] = useState("");
  const [color, setColor] = useState<WorkspaceColor>("blue");
  const [sample, setSample] = useState(true);
  const setWorkspace = useUiStore((s) => s.setWorkspace);
  const create = useMutation({
    mutationFn: async () => {
      const ws = await api<WorkspaceDto>("POST", "/workspaces", { name: name.trim(), color });
      if (sample) await api("POST", `/workspaces/${ws.id}/sample`);
      return ws;
    },
    onSuccess: async (ws) => {
      await queryClient.invalidateQueries({ queryKey: qk.workspaces });
      setWorkspace(ws.id);
      toast.success(t("setup.workspace.created", { name: ws.name }));
      onDone();
    },
  });
  return (
    <form
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (name.trim()) create.mutate();
      }}
    >
      <StepHeading title={t("setup.workspace.heading")} body={t("setup.workspace.body")} />
      <div className="space-y-1">
        <Label htmlFor="setup-ws">{t("setup.workspace.name")}</Label>
        <Input
          id="setup-ws"
          value={name}
          maxLength={80}
          placeholder={t("workspace.namePlaceholder")}
          onChange={(e) => setName(e.target.value)}
        />
      </div>
      <fieldset className="space-y-1">
        <legend className="text-sm font-medium">{t("setup.workspace.color")}</legend>
        <div className="flex flex-wrap gap-2">
          {WORKSPACE_COLORS.map((c) => (
            <button
              key={c}
              type="button"
              aria-label={c}
              aria-pressed={c === color}
              onClick={() => setColor(c)}
              className={cn(
                "grid size-11 place-items-center rounded-md focus-visible:outline-2 focus-visible:outline-ring",
                c === color && "ring-2 ring-foreground",
              )}
            >
              <WorkspaceTile color={c} />
            </button>
          ))}
        </div>
      </fieldset>
      <div className="flex items-center gap-2">
        <Checkbox
          id="setup-sample"
          checked={sample}
          onCheckedChange={(v) => setSample(v === true)}
        />
        <Label htmlFor="setup-sample">{t("setup.workspace.sample")}</Label>
      </div>
      {create.error && <ErrorText>{create.error.message}</ErrorText>}
      <Button type="submit" disabled={!name.trim() || create.isPending}>
        {t("setup.workspace.create")}
      </Button>
    </form>
  );
}

/* ------------------------------------------------------------------ 7 tour */

const TOUR = [
  { key: "chat", icon: MessageSquare },
  { key: "canvas", icon: Layers },
  { key: "review", icon: BookOpen },
] as const;

function TourStep() {
  const [playing, setPlaying] = useState(true);
  const [i, setI] = useAutoAdvance(TOUR.length, 10_000, playing);
  const slide = TOUR[i] ?? TOUR[0];
  const Icon = slide.icon;
  return (
    <div className="space-y-4">
      <StepHeading title={t("setup.tour.heading")} body="" />
      <div className="flex min-h-40 gap-4 rounded-xl border p-5" aria-live="polite">
        <Icon className="size-6 shrink-0 text-muted-foreground" aria-hidden />
        <div className="space-y-1">
          <h3 className="text-sm font-medium">{t(`setup.tour.${slide.key}.title`)}</h3>
          <p className="text-[13px] text-muted-foreground">{t(`setup.tour.${slide.key}.body`)}</p>
        </div>
      </div>
      <div className="flex items-center gap-2">
        {TOUR.map((s, n) => (
          <button
            key={s.key}
            type="button"
            aria-label={t(`setup.tour.${s.key}.title`)}
            aria-current={n === i}
            onClick={() => setI(n)}
            className={cn("h-1.5 flex-1 rounded-full bg-muted", n <= i && "bg-foreground")}
          />
        ))}
        <Button
          size="icon"
          variant="ghost"
          aria-label={playing ? t("setup.tour.pause") : t("setup.tour.play")}
          onClick={() => setPlaying(!playing)}
        >
          {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
        </Button>
      </div>
    </div>
  );
}
