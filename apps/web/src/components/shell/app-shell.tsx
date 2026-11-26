import { DesktopShell, TabletShell } from "@/components/shell/desktop-shell";
import { PhoneShell } from "@/components/shell/phone-shell";
import { useLayoutMode } from "@/hooks/use-layout-mode";

export function AppShell() {
  const mode = useLayoutMode();
  if (mode === "phone") return <PhoneShell />;
  if (mode === "tablet") return <TabletShell />;
  return <DesktopShell />;
}
