import { AppShell } from "@/components/shell/app-shell";
import { ThemeProvider } from "@/components/theme-provider";
import { Toaster } from "@/components/ui/sonner";
import { TooltipProvider } from "@/components/ui/tooltip";

export function App() {
  return (
    <ThemeProvider>
      <TooltipProvider delayDuration={300}>
        <AppShell />
        <Toaster />
      </TooltipProvider>
    </ThemeProvider>
  );
}
