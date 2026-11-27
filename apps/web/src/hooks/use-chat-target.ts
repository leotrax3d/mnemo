import type { ProviderId, ProviderStatus, SessionDto } from "@mnemo/core";
import { useProviders } from "@/hooks/use-data";
import { useUiStore } from "@/stores/ui";

export interface ChatTarget {
  provider: ProviderId;
  model: string | null;
  status: ProviderStatus | undefined;
}

/** Provider + model the chat uses: the open session's, else the next-chat choice, else default. */
export function useChatTarget(session: SessionDto | undefined): ChatTarget | null {
  const { data } = useProviders();
  const next = useUiStore((s) => s.nextChat);
  if (!data) return null;
  const provider = session?.provider ?? next?.provider ?? data.defaultProvider;
  const status = data.providers.find((p) => p.id === provider);
  const nextModel = next?.provider === provider ? next.model : null;
  const model = session
    ? (session.model ?? status?.model ?? null)
    : (nextModel ?? status?.model ?? null);
  return { provider, model, status };
}
