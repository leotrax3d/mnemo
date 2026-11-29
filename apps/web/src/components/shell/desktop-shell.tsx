import { useState } from "react";
import { Sidebar } from "@/components/shell/sidebar";
import { ChatPanel } from "@/components/shell/chat-panel";
import { MainPanel } from "@/components/shell/main-panel";
import { ResizableHandle, ResizablePanel, ResizablePanelGroup } from "@/components/ui/resizable";
import { Sheet, SheetContent, SheetDescription, SheetTitle } from "@/components/ui/sheet";
import { useActiveWorkspace } from "@/hooks/use-data";
import { t } from "@/i18n";
import { useUiStore } from "@/stores/ui";

/** Desktop: center the chat until the user opens an object or a workspace tool. */
export function DesktopShell() {
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const toggleSidebar = useUiStore((s) => s.toggleSidebar);

  return (
    <div className="flex h-dvh overflow-hidden">
      <Sidebar collapsed={collapsed} onToggle={toggleSidebar} />
      <ChatCanvasSplit chatDefault={420} />
    </div>
  );
}

/** Tablet (768-1023 px): the sidebar moves into a Sheet; chat and canvas stay side by side. */
export function TabletShell() {
  const [open, setOpen] = useState(false);

  return (
    <div className="flex h-dvh overflow-hidden">
      <Sheet open={open} onOpenChange={setOpen}>
        <SheetContent side="left" className="w-60 gap-0 p-0 sm:max-w-60 [&>button]:hidden">
          <SheetTitle className="sr-only">{t("sidebar.workspaces")}</SheetTitle>
          <SheetDescription className="sr-only">{t("sidebar.open")}</SheetDescription>
          <Sidebar className="w-full border-r-0" onNavigate={() => setOpen(false)} />
        </SheetContent>
      </Sheet>
      <ChatCanvasSplit chatDefault={360} onOpenSidebar={() => setOpen(true)} />
    </div>
  );
}

function ChatCanvasSplit({
  chatDefault,
  onOpenSidebar,
}: {
  chatDefault: number;
  onOpenSidebar?: () => void;
}) {
  const workspaceId = useActiveWorkspace().workspace?.id;
  const canvasOpen = useUiStore((s) =>
    workspaceId ? (s.canvasOpen[workspaceId] ?? Boolean(s.tabs[workspaceId]?.active)) : false,
  );
  const mainView = useUiStore((s) => s.mainView);
  const setCanvasOpen = useUiStore((s) => s.setCanvasOpen);
  const split = mainView !== "canvas" || canvasOpen;

  return (
    <ResizablePanelGroup orientation="horizontal" className="min-w-0 flex-1">
      <ResizablePanel
        id="chat"
        defaultSize={split ? chatDefault : "100%"}
        minSize={split ? 320 : 0}
        maxSize={split ? "60%" : "100%"}
      >
        <ChatPanel
          {...(onOpenSidebar ? { onOpenSidebar } : {})}
          {...(workspaceId && mainView === "canvas"
            ? {
                canvas: { open: canvasOpen, toggle: () => setCanvasOpen(workspaceId, !canvasOpen) },
              }
            : {})}
        />
      </ResizablePanel>
      {split && (
        <>
          <ResizableHandle />
          <ResizablePanel id="canvas" minSize="30%">
            <MainPanel />
          </ResizablePanel>
        </>
      )}
    </ResizablePanelGroup>
  );
}
