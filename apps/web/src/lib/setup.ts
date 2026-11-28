import {
  SETUP_STEPS,
  type ProviderId,
  type ProviderStatus,
  type SetupStatus,
  type SetupStep,
  type SetupTask,
  type UpdateSetupBody,
} from "@mnemo/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { api, queryClient } from "@/lib/api";

export const setupKey = ["setup"] as const;
export const diagnosticsKey = ["diagnostics"] as const;

export function useSetupStatus() {
  return useQuery({ queryKey: setupKey, queryFn: () => api<SetupStatus>("GET", "/setup") });
}

export function useSaveSetup() {
  return useMutation({
    mutationFn: (body: UpdateSetupBody) => api<SetupStatus>("PUT", "/setup", body),
    onSuccess: (d) => queryClient.setQueryData(setupKey, d),
  });
}

/** Polls a setup task (npm install, ollama pull) once a second until it finishes. */
export function useSetupTask(id: string | null) {
  return useQuery({
    queryKey: ["setup-task", id],
    queryFn: () => api<SetupTask>("GET", `/setup/tasks/${id ?? ""}`),
    enabled: Boolean(id),
    refetchInterval: (q) => (q.state.data && q.state.data.status !== "running" ? false : 1000),
  });
}

export function stepIndex(step: SetupStep): number {
  return SETUP_STEPS.indexOf(step);
}

export function nextStep(step: SetupStep, dir: 1 | -1): SetupStep {
  const i = Math.min(SETUP_STEPS.length - 1, Math.max(0, stepIndex(step) + dir));
  return SETUP_STEPS[i] ?? "welcome";
}

/** Percent of the wizard done, for the progress bar. */
export function setupProgress(step: SetupStep): number {
  return Math.round((stepIndex(step) / (SETUP_STEPS.length - 1)) * 100);
}

/** Order of preference for the default agent recommendation. */
const PREFERENCE: ProviderId[] = ["claude-code", "codex", "anthropic-api", "openai-api", "ollama"];

/** The provider to recommend: the most capable one that is ready (API ones need a key). */
export function recommendProvider(providers: readonly ProviderStatus[]): ProviderId | null {
  const ready = (p: ProviderStatus) => p.available && (p.kind !== "api-key" || p.hasKey === true);
  for (const id of PREFERENCE) {
    const p = providers.find((x) => x.id === id);
    if (p && ready(p)) return id;
  }
  return null;
}

/** Ticks 0..count-1 every `ms` while `playing`; for the guided tour. */
export function useAutoAdvance(count: number, ms: number, playing: boolean) {
  const [i, setI] = useState(0);
  useEffect(() => {
    if (!playing) return;
    const timer = setInterval(() => setI((x) => (x + 1 < count ? x + 1 : x)), ms);
    return () => clearInterval(timer);
  }, [count, ms, playing]);
  return [i, setI] as const;
}

/** The URL a phone should open: prefer a VPN-looking (100.x) address, else the first LAN one. */
export function phoneUrl(urls: readonly string[]): string | null {
  return urls.find((u) => /\/\/100\./.test(u)) ?? urls[0] ?? null;
}
