import {
  MIN_PASSWORD,
  type PairingCode,
  type RemoteSettingsDto,
  type UpdateRemoteBody,
} from "@mnemo/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { Info, LogOut, MonitorSmartphone, RotateCw } from "lucide-react";
import { useState, type FormEvent } from "react";
import { toast } from "sonner";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { relativeTime } from "@/lib/time";

const DOCS = "docs/remote-access.md";

/** Settings → Remote access: LAN/VPN mode, password, pairing codes and signed-in devices. */
export function RemotePage() {
  const { data, isLoading, error } = useQuery({
    queryKey: qk.remote,
    queryFn: () => api<RemoteSettingsDto>("GET", "/remote"),
  });
  const save = useMutation({
    mutationFn: (body: UpdateRemoteBody) => api<RemoteSettingsDto>("PUT", "/remote", body),
    onSuccess: (d) => queryClient.setQueryData(qk.remote, d),
    onError: (e) => toast.error(e.message),
  });
  const revoke = useMutation({
    mutationFn: (id: string) => api("DELETE", `/remote/devices/${id}`),
    onSuccess: () => void queryClient.invalidateQueries({ queryKey: qk.remote }),
    onError: (e) => toast.error(e.message),
  });

  return (
    <section aria-labelledby="remote-heading" className="space-y-5">
      <div className="space-y-1">
        <h2 id="remote-heading" className="text-base">
          {t("remote.title")}
        </h2>
        <p className="text-[13px] text-muted-foreground">{t("remote.intro")}</p>
      </div>
      {isLoading && <Skeleton className="h-40 w-full" />}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {error.message}
        </p>
      )}
      {data && (
        <>
          <div className="space-y-3 rounded-xl border p-4">
            <div className="flex items-start gap-3">
              <Checkbox
                id="remote-enabled"
                checked={data.enabled}
                disabled={save.isPending || (!data.passwordSet && !data.enabled)}
                onCheckedChange={(v) => save.mutate({ enabled: v === true })}
                className="mt-0.5"
              />
              <div className="min-w-0 flex-1 space-y-1">
                <Label htmlFor="remote-enabled">{t("remote.enable")}</Label>
                <p className="text-[13px] text-muted-foreground">
                  {data.passwordSet ? t("remote.enableHint") : t("remote.needPassword")}
                </p>
              </div>
              <Badge variant={data.active ? "default" : "secondary"}>
                {data.active ? t("remote.on") : t("remote.off")}
              </Badge>
            </div>
            {data.restartNeeded && (
              <p className="flex items-start gap-2 rounded-lg bg-muted px-3 py-2 text-[13px]">
                <RotateCw className="mt-0.5 size-4 shrink-0" aria-hidden />
                {data.enabled ? t("remote.restartOn") : t("remote.restartOff")}
              </p>
            )}
            {data.active && data.urls.length > 0 && (
              <div className="space-y-1">
                <p className="text-[13px] text-muted-foreground">{t("remote.urls")}</p>
                <ul className="space-y-0.5">
                  {data.urls.map((u) => (
                    <li key={u} className="font-mono text-[13px] break-all">
                      {u}
                    </li>
                  ))}
                </ul>
              </div>
            )}
          </div>

          <PasswordForm
            passwordSet={data.passwordSet}
            pending={save.isPending}
            onSave={(password) => save.mutateAsync({ password })}
          />

          <Pairing />

          <div className="space-y-2">
            <h3 className="text-sm">{t("remote.devices")}</h3>
            {data.devices.length === 0 ? (
              <p className="text-[13px] text-muted-foreground">{t("remote.noDevices")}</p>
            ) : (
              <ul className="divide-y rounded-xl border">
                {data.devices.map((d) => (
                  <li key={d.id} className="flex items-center gap-3 px-4 py-3">
                    <MonitorSmartphone
                      className="size-4 shrink-0 text-muted-foreground"
                      aria-hidden
                    />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm">
                        {d.label}
                        {d.current && (
                          <span className="text-muted-foreground"> · {t("remote.thisDevice")}</span>
                        )}
                      </p>
                      <p className="text-[13px] text-muted-foreground">
                        {t("remote.lastSeen", { when: relativeTime(d.lastSeen) })}
                      </p>
                    </div>
                    <Button
                      variant="ghost"
                      size="sm"
                      className="pointer-coarse:h-11"
                      onClick={() => revoke.mutate(d.id)}
                      aria-label={t("remote.signOutDevice", { name: d.label })}
                    >
                      <LogOut />
                      {t("remote.signOut")}
                    </Button>
                  </li>
                ))}
              </ul>
            )}
          </div>

          <p className="flex items-start gap-2 text-[13px] text-muted-foreground">
            <Info className="mt-0.5 size-4 shrink-0" aria-hidden />
            <span>{t("remote.docs", { file: DOCS })}</span>
          </p>
        </>
      )}
    </section>
  );
}

function PasswordForm({
  passwordSet,
  pending,
  onSave,
}: {
  passwordSet: boolean;
  pending: boolean;
  onSave: (password: string) => Promise<unknown>;
}) {
  const [pw, setPw] = useState("");
  const [again, setAgain] = useState("");
  const mismatch = again.length > 0 && pw !== again;
  const tooShort = pw.length > 0 && pw.length < MIN_PASSWORD;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (mismatch || tooShort || !pw) return;
    await onSave(pw);
    setPw("");
    setAgain("");
    toast.success(t("remote.passwordSaved"));
  };
  return (
    <form onSubmit={(e) => void submit(e)} className="space-y-3 rounded-xl border p-4">
      <div className="space-y-1">
        <h3 className="text-sm">
          {passwordSet ? t("remote.changePassword") : t("remote.setPassword")}
        </h3>
        <p className="text-[13px] text-muted-foreground">
          {t("remote.passwordHint", { n: String(MIN_PASSWORD) })}
        </p>
      </div>
      <div className="grid gap-3 sm:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="remote-pw">{t("remote.newPassword")}</Label>
          <Input
            id="remote-pw"
            type="password"
            autoComplete="new-password"
            value={pw}
            onChange={(e) => setPw(e.target.value)}
            aria-invalid={tooShort}
            className="pointer-coarse:h-11"
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="remote-pw2">{t("remote.repeatPassword")}</Label>
          <Input
            id="remote-pw2"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={(e) => setAgain(e.target.value)}
            aria-invalid={mismatch}
            className="pointer-coarse:h-11"
          />
        </div>
      </div>
      {(mismatch || tooShort) && (
        <p role="alert" className="text-[13px] text-red-600 dark:text-red-400">
          {mismatch ? t("remote.mismatch") : t("remote.passwordHint", { n: String(MIN_PASSWORD) })}
        </p>
      )}
      <Button
        type="submit"
        size="sm"
        disabled={pending || !pw || pw !== again || tooShort}
        className="pointer-coarse:h-11"
      >
        {t("remote.savePassword")}
      </Button>
    </form>
  );
}

function Pairing() {
  const make = useMutation({
    mutationFn: () => api<PairingCode>("POST", "/remote/pairing"),
    onError: (e) => toast.error(e.message),
  });
  return (
    <div className="space-y-3 rounded-xl border p-4">
      <div className="space-y-1">
        <h3 className="text-sm">{t("remote.pairTitle")}</h3>
        <p className="text-[13px] text-muted-foreground">{t("remote.pairHint")}</p>
      </div>
      {make.data && (
        <p className="flex flex-wrap items-baseline gap-x-3">
          <span className="font-mono text-2xl tracking-widest" aria-live="polite">
            {make.data.code}
          </span>
          <span className="text-[13px] text-muted-foreground">
            {t("remote.pairExpires", { when: relativeTime(make.data.expiresAt) })}
          </span>
        </p>
      )}
      <Button
        variant="outline"
        size="sm"
        onClick={() => make.mutate()}
        disabled={make.isPending}
        className="pointer-coarse:h-11"
      >
        {make.data ? t("remote.pairAgain") : t("remote.pairCreate")}
      </Button>
    </div>
  );
}
