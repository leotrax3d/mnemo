import type { AuthStatus } from "@mnemo/core";
import { useQuery } from "@tanstack/react-query";
import { api, qk } from "./api";

export function useAuthStatus() {
  return useQuery({
    queryKey: qk.auth,
    queryFn: () => api<AuthStatus>("GET", "/auth/status"),
    staleTime: Infinity,
    retry: 2,
  });
}
