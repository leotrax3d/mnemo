import {
  ChartColumn,
  GalleryVerticalEnd,
  Library,
  MessageSquare,
  Plus,
  type LucideIcon,
} from "lucide-react";
import type { ReactNode } from "react";
import { EmptyState } from "@/components/empty-state";
import { Logo } from "@/components/logo";
import { AgentBadge, ChatPanel } from "@/components/shell/chat-panel";
import { ThemeMenu } from "@/components/theme-menu";
import { Button } from "@/components/ui/button";
import { t, type MessageKey } from "@/i18n";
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

  return (
    <div className="flex h-dvh flex-col overflow-hidden">
      <header className="flex h-14 shrink-0 items-center justify-between border-b pr-3 pl-5">
        <Logo />
        <div className="flex items-center gap-1">
          {tab === "chat" && <AgentBadge />}
          <ThemeMenu align="end" />
        </div>
      </header>

      <main className="min-h-0 flex-1">
        {tab === "chat" && <ChatPanel showHeader={false} className="pt-2" />}
        {tab === "library" && (
          <Screen title={t("library.title")}>
            <Button variant="outline" className="h-11 w-full justify-start">
              <Plus />
              {t("sidebar.newWorkspace")}
            </Button>
            <EmptyState
              icon={Library}
              title={t("library.emptyTitle")}
              description={t("library.emptyBody")}
            />
          </Screen>
        )}
        {tab === "review" && (
          <Screen title={t("review.title")}>
            <EmptyState
              icon={GalleryVerticalEnd}
              title={t("review.emptyTitle")}
              description={t("review.emptyBody")}
            />
          </Screen>
        )}
        {tab === "stats" && (
          <Screen title={t("stats.title")}>
            <EmptyState
              icon={ChartColumn}
              title={t("stats.emptyTitle")}
              description={t("stats.emptyBody")}
            />
          </Screen>
        )}
      </main>

      <nav
        aria-label={t("nav.primary")}
        className="grid shrink-0 grid-cols-4 border-t bg-background pb-[env(safe-area-inset-bottom)]"
      >
        {TABS.map(({ id, label, Icon }) => {
          const active = id === tab;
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

function Screen({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="h-full overflow-y-auto px-5 py-6">
      <h1 className="pb-5 text-2xl">{title}</h1>
      <div className="flex flex-col gap-4">{children}</div>
    </div>
  );
}
