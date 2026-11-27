import { QueryClientProvider } from "@tanstack/react-query";
import { AuthGate } from "@/components/auth/auth-gate";
import { SettingsDialog } from "@/components/settings/settings-dialog";
import { AppShell } from "@/components/shell/app-shell";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useServerEvents } from "@/hooks/use-server-events";
import { queryClient } from "@/lib/api";

function LiveUpdates() {
  useServerEvents();
  return null;
}

export function App() {
  return (
    <QueryClientProvider client={queryClient}>
      <ThemeProvider>
        <TooltipProvider delayDuration={300}>
          <AuthGate>
            <LiveUpdates />
            <AppShell />
            <SettingsDialog />
          </AuthGate>
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
