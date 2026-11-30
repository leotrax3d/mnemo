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

/** Share links exist only for an authenticated session reached over remote HTTPS. */
export function useCanShareLinks(): boolean {
  const { data: auth } = useAuthStatus();
  return Boolean(
    auth?.remote &&
    auth.authenticated &&
    auth.csrf &&
    location.protocol === "https:" &&
    !["localhost", "127.0.0.1", "[::1]"].includes(location.hostname),
  );
}
