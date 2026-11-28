import { ConfusionSuggestions } from "@/components/study/learning-aids";
import {
  ChartColumn,
  GalleryVerticalEnd,
  Library,
  Search,
  MessageSquare,
  Plus,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { Logo } from "@/components/logo";
import { Canvas } from "@/components/shell/canvas";
import { ChatPanel } from "@/components/shell/chat-panel";
import { WorkspaceList } from "@/components/shell/sidebar";
import { ReviewScreen } from "@/components/review/review-screen";
import { StatsPage } from "@/components/stats/stats-page";
import { ThemeMenu } from "@/components/theme-menu";
import { PluginObjectsButton } from "@/components/settings/plugins";
import { Button } from "@/components/ui/button";
import { NewWorkspaceDialog } from "@/components/workspace-dialog";
import { useActiveWorkspace, useObjects } from "@/hooks/use-data";
import { useSubjectStructure } from "@/hooks/use-subjects";
import { t, type MessageKey } from "@/i18n";
import { OBJECT_ICONS, objectMeta } from "@/lib/objects";
import { cn } from "@/lib/utils";
import { useUiStore, type MobileTab } from "@/stores/ui";

const TABS: { id: MobileTab; label: MessageKey; Icon: LucideIcon }[] = [
  { id: "chat", label: "nav.chat", Icon: MessageSquare },
  { id: "library", label: "nav.library", Icon: Library },
  { id: "review", label: "nav.review", Icon: GalleryVerticalEnd },
  { id: "stats", label: "nav.stats", Icon: ChartColumn },
];

/** Phone (< 768 px): one screen at a time with a bottom tab bar. */
export function PhoneShell() {
  const tab = useUiStore((s) => s.mobileTab);
  const setTab = useUiStore((s) => s.setMobileTab);
  const objectOpen = useUiStore((s) => s.phoneObjectOpen);
  const setObjectOpen = useUiStore((s) => s.setPhoneObjectOpen);
  const openSettings = useUiStore((s) => s.setSettingsOpen);

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      {!objectOpen && (
        <header className="flex h-14 shrink-0 items-center justify-between border-b pr-2 pl-5">
          <Logo />
          <div className="flex items-center gap-1">
            <Button
              variant="ghost"
              size="icon"
              className="size-11"
              aria-label={t("settings.title")}
              onClick={() => openSettings(true)}
            >
              <Settings />
            </Button>
            <ThemeMenu align="end" />
          </div>
        </header>
      )}

      <main className="min-h-0 flex-1">
        {objectOpen ? (
          <Canvas onBack={() => setObjectOpen(false)} />
        ) : (
          <>
            {tab === "chat" && <ChatPanel showHeader={false} className="pt-2" />}
            {tab === "library" && <LibraryScreen />}
            {tab === "review" && (
              <Screen title={t("review.title")}>
                <ReviewScreen />
              </Screen>
            )}
            {tab === "stats" && (
              <Screen title={t("stats.title")}>
                <StatsPage />
              </Screen>
            )}
          </>
        )}
      </main>

      <nav
        aria-label={t("nav.primary")}
        className="grid shrink-0 grid-cols-4 border-t bg-background pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map(({ id, label, Icon }) => {
          const active = id === tab && !objectOpen;
          return (
            <Button
              key={id}
              variant="ghost"
              onClick={() => setTab(id)}
              aria-current={active ? "page" : undefined}
              className={cn(
                "h-14 flex-col gap-1 rounded-none text-xs font-medium hover:bg-transparent",
                active ? "text-foreground" : "text-muted-foreground",
              )}
            >
              <Icon className="size-5" strokeWidth={active ? 2 : 1.75} />
              {t(label)}
            </Button>
          );
        })}
      </nav>
    </div>
  );
}

function LibraryScreen() {
  const [creating, setCreating] = useState(false);
  const subjectMode = Boolean(useSubjectStructure().data);
  const { workspace } = useActiveWorkspace();
  const { data: objects, isLoading } = useObjects(workspace?.id);
  const openObject = useUiStore((s) => s.openObject);
  const newObject = useUiStore((s) => s.setNewObject);
  return (
    <Screen title={t("library.title")}>
      <Button
        variant="outline"
        className="h-11 w-full justify-start"
        onClick={() => setCreating(true)}
      >
        <Plus />
        {subjectMode ? t("subjects.new") : t("sidebar.newWorkspace")}
      </Button>
      <div className="-mx-3">
        <WorkspaceList large />
      </div>
      {workspace && (
        <section aria-labelledby="lib-objects" className="space-y-2">
          <h2 id="lib-objects" className="text-xs font-medium text-muted-foreground">
            {t("library.objects", { workspace: workspace.name })}
          </h2>
          <ConfusionSuggestions wsId={workspace.id} />
          <PluginObjectsButton workspace={workspace.id} />
          <Button
            variant="outline"
            className="h-11 w-full justify-start text-muted-foreground"
            onClick={() => useUiStore.getState().setPalette({ mode: "all" })}
          >
            <Search />
            {t("palette.open")}
          </Button>
          <Button
            variant="outline"
            className="h-11 w-full justify-start"
            onClick={() => newObject({})}
          >
            <Plus />
            {t("newObject.title")}
          </Button>
          {!isLoading && !objects?.length && (
            <EmptyState
              icon={Library}
              title={t("library.emptyTitle")}
              description={t("library.emptyBody")}
            />
          )}
          <ul className="space-y-2">
            {objects?.map((o) => {
              const Icon = OBJECT_ICONS[o.type];
              return (
                <li key={o.id}>
                  <button
                    type="button"
                    onClick={() => openObject(workspace.id, o.id)}
                    className="flex min-h-14 w-full items-center gap-3 rounded-xl border p-3 text-left outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50"
                  >
                    <Icon className="size-4 shrink-0 text-muted-foreground" aria-hidden />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm font-medium">{o.title}</span>
                      <span className="block text-xs text-muted-foreground">
                        {objectMeta(o.type, o.itemCount)}
                      </span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <NewWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </Screen>
  );
}

function Screen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto px-5 py-6">
      <h1 className="pb-5 text-2xl">{title}</h1>
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}
