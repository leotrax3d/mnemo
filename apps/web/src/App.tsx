import { QueryClientProvider } from "@tanstack/react-query";
import { AuthGate } from "@/components/auth/auth-gate";
import { NewObjectDialog } from "@/components/new-object-dialog";
import { CommandPalette } from "@/components/palette/command-palette";
import { ShortcutsDialog } from "@/components/palette/shortcuts-dialog";
import { useGlobalShortcuts } from "@/hooks/use-global-shortcuts";
import { SettingsDialog } from "@/components/settings/settings-dialog";
import { SetupAutoOpen, SetupWizard } from "@/components/setup/setup-wizard";
import { AppShell } from "@/components/shell/app-shell";
import { ExamRunner } from "@/components/study/exam-runner";
import { FeynmanDialog } from "@/components/study/feynman-dialog";
import { ExamSetupDialog } from "@/components/study/exam-setup-dialog";
import { PlanDialog } from "@/components/study/plan-dialog";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";
import { useServerEvents } from "@/hooks/use-server-events";
import { queryClient } from "@/lib/api";

function LiveUpdates() {
  useServerEvents();
  useGlobalShortcuts();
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
            <SetupWizard />
            <SetupAutoOpen />
            <PlanDialog />
            <ExamSetupDialog />
            <ExamRunner />
            <FeynmanDialog />
            <NewObjectDialog />
            <CommandPalette />
            <ShortcutsDialog />
          </AuthGate>
          <Toaster />
        </TooltipProvider>
      </ThemeProvider>
    </QueryClientProvider>
  );
}
