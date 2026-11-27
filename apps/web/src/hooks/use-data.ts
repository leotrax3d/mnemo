import type {
  LearningObject,
  ObjectSummary,
  ProvidersDto,
  SessionDetail,
  SessionDto,
  WorkspaceDto,
} from "@mnemo/core";
import { useQuery } from "@tanstack/react-query";
import { api, qk } from "@/lib/api";
import { useUiStore } from "@/stores/ui";

export function useWorkspaces() {
  return useQuery({
    queryKey: qk.workspaces,
    queryFn: () => api<WorkspaceDto[]>("GET", "/workspaces"),
  });
}

/** The active workspace, falling back to the first one when the stored id is gone. */
export function useActiveWorkspace(): { workspace: WorkspaceDto | null; loading: boolean } {
  const { data, isLoading } = useWorkspaces();
  const id = useUiStore((s) => s.activeWorkspaceId);
  const ws = data?.find((w) => w.id === id) ?? data?.[0] ?? null;
  return { workspace: ws, loading: isLoading };
}

export function useObjects(ws: string | undefined) {
  return useQuery({
    queryKey: qk.objects(ws ?? ""),
    queryFn: () => api<ObjectSummary[]>("GET", `/workspaces/${ws}/objects`),
    enabled: Boolean(ws),
  });
}

export function useObject(ws: string | undefined, id: string | null | undefined) {
  return useQuery({
    queryKey: qk.object(ws ?? "", id ?? ""),
    queryFn: () => api<LearningObject>("GET", `/workspaces/${ws}/objects/${id}`),
    enabled: Boolean(ws && id),
    retry: false,
  });
}

export function useSessions(ws: string | undefined) {
  return useQuery({
    queryKey: qk.sessions(ws ?? ""),
    queryFn: () => api<SessionDto[]>("GET", `/workspaces/${ws}/sessions`),
    enabled: Boolean(ws),
  });
}

export function useSession(ws: string | undefined, sid: string | null | undefined) {
  return useQuery({
    queryKey: qk.session(ws ?? "", sid ?? ""),
    queryFn: () => api<SessionDetail>("GET", `/workspaces/${ws}/sessions/${sid}`),
    enabled: Boolean(ws && sid),
    retry: false,
    staleTime: 0,
  });
}

export function useProviders() {
  return useQuery({
    queryKey: qk.providers,
    queryFn: () => api<ProvidersDto>("GET", "/providers"),
    staleTime: 60_000,
  });
}
