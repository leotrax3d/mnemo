import type { AuthStatus } from "@mnemo/core";
import { useMutation, useQuery } from "@tanstack/react-query";
import { KeyRound, Loader2, Smartphone } from "lucide-react";
import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { Logo } from "@/components/logo";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { t } from "@/i18n";
import { api, qk, queryClient, setCsrfToken } from "@/lib/api";

function useAuthStatus() {
  return useQuery({
    queryKey: qk.auth,
    queryFn: () => api<AuthStatus>("GET", "/auth/status"),
    staleTime: Infinity,
    retry: 2,
  });
}

/**
 * Shows the app on this machine and to logged-in devices; everyone else gets the login screen.
 * When the server can't be reached the app still renders (its own error states explain it).
 */
export function AuthGate({ children }: { children: ReactNode }) {
  const { data, isLoading } = useAuthStatus();
  useEffect(() => setCsrfToken(data?.csrf), [data?.csrf]);
  if (isLoading) return null;
  if (data && !data.authenticated) return <LoginScreen />;
  return children;
}

function LoginScreen() {
  const [tab, setTab] = useState("password");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const login = useMutation({
    mutationFn: () =>
      tab === "password"
        ? api<{ csrf: string }>("POST", "/auth/login", { password })
        : api<{ csrf: string }>("POST", "/auth/pair", { code }),
    onSuccess: async (res) => {
      setCsrfToken(res.csrf);
      await queryClient.resetQueries();
    },
  });
  const submit = (e: FormEvent) => {
    e.preventDefault();
    login.mutate();
  };
  return (
    <main className="flex min-h-dvh items-center justify-center bg-background px-4 py-10">
      <div className="w-full max-w-sm space-y-6">
        <div className="space-y-2 text-center">
          <Logo className="justify-center" />
          <h1 className="text-xl">{t("auth.title")}</h1>
          <p className="text-sm text-muted-foreground">{t("auth.body")}</p>
        </div>
        <Tabs
          value={tab}
          onValueChange={(v) => {
            setTab(v);
            login.reset();
          }}
        >
          <TabsList className="grid w-full grid-cols-2">
            <TabsTrigger value="password">
              <KeyRound />
              {t("auth.password")}
            </TabsTrigger>
            <TabsTrigger value="pair">
              <Smartphone />
              {t("auth.pairing")}
            </TabsTrigger>
          </TabsList>
          <form onSubmit={submit} className="mt-4 space-y-4">
            <TabsContent value="password" className="space-y-2">
              <Label htmlFor="login-password">{t("auth.password")}</Label>
              <Input
                id="login-password"
                type="password"
                autoComplete="current-password"
                autoFocus
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="pointer-coarse:h-11"
              />
            </TabsContent>
            <TabsContent value="pair" className="space-y-2">
              <Label htmlFor="login-code">{t("auth.code")}</Label>
              <Input
                id="login-code"
                inputMode="text"
                autoCapitalize="characters"
                autoComplete="one-time-code"
                placeholder="ABCD-2345"
                value={code}
                onChange={(e) => setCode(e.target.value)}
                className="font-mono tracking-widest uppercase pointer-coarse:h-11"
              />
              <p className="text-[13px] text-muted-foreground">{t("auth.codeHint")}</p>
            </TabsContent>
            {login.error && (
              <p role="alert" className="text-sm text-red-600 dark:text-red-400">
                {login.error.message}
              </p>
            )}
            <Button
              type="submit"
              className="w-full pointer-coarse:h-11"
              disabled={login.isPending || (tab === "password" ? !password : !code.trim())}
            >
              {login.isPending && <Loader2 className="motion-safe:animate-spin" />}
              {t("auth.submit")}
            </Button>
          </form>
        </Tabs>
      </div>
    </main>
  );
}
