import {
  ChartColumn,
  GalleryVerticalEnd,
  PanelLeftClose,
  PanelLeftOpen,
  Plus,
  Search,
  Settings,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";
import { Logo, LogoMark } from "@/components/logo";
import { Kbd } from "@/components/palette/kbd";
import { useBindings } from "@/stores/shortcuts";
import { ThemeMenu } from "@/components/theme-menu";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Skeleton } from "@/components/ui/skeleton";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { NewWorkspaceDialog } from "@/components/workspace-dialog";
import { useActiveWorkspace, useWorkspaces } from "@/hooks/use-data";
import { useOverview } from "@/hooks/use-review-scope";
import { useSubjectStructure } from "@/hooks/use-subjects";
import { t } from "@/i18n";
import { WorkspaceTile } from "@/components/workspace-tile";
import { SubjectTree } from "@/components/subjects/subject-tree";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

interface SidebarProps {
  collapsed?: boolean;
  onToggle?: () => void;
  /** Called after a workspace was picked (tablet closes its Sheet). */
  onNavigate?: () => void;
  className?: string;
}

/** Workspace sidebar. Expanded: 240 px. Collapsed: a 56 px icon rail. */
export function Sidebar({ collapsed = false, onToggle, onNavigate, className }: SidebarProps) {
  const subjectMode = Boolean(useSubjectStructure().data);
  const label = subjectMode ? t("subjects.new") : t("sidebar.newWorkspace");
  const toggleLabel = collapsed ? t("sidebar.expand") : t("sidebar.collapse");
  const [creating, setCreating] = useState(false);
  const openSettings = useUiStore((s) => s.setSettingsOpen);
  const paletteKey = useBindings()["palette.open"];

  return (
    <aside
      aria-label={subjectMode ? t("subjects.title") : t("sidebar.workspaces")}
      data-collapsed={collapsed}
      className={cn(
        "flex h-full shrink-0 flex-col border-r bg-sidebar text-sidebar-foreground transition-[width] duration-250 ease-out",
        collapsed ? "w-14" : "w-60",
        className,
      )}
    >
      <div
        className={cn(
          "flex h-14 shrink-0 items-center",
          collapsed ? "justify-center px-2" : "justify-between pr-2 pl-5",
        )}
      >
        {collapsed ? <span className="sr-only">mnemo</span> : <Logo />}
        {onToggle && (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                onClick={onToggle}
                aria-label={toggleLabel}
                aria-expanded={!collapsed}
              >
                {collapsed ? <PanelLeftOpen /> : <PanelLeftClose />}
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{toggleLabel}</TooltipContent>
          </Tooltip>
        )}
      </div>

      <div className={cn("pb-2", collapsed ? "flex justify-center px-2" : "px-3")}>
        {collapsed ? (
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="outline"
                size="icon"
                aria-label={label}
                onClick={() => setCreating(true)}
              >
                <Plus />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        ) : (
          <Button
            variant="outline"
            className="w-full justify-start"
            onClick={() => setCreating(true)}
          >
            <Plus />
            {label}
          </Button>
        )}
        {!collapsed && (
          <Button
            variant="ghost"
            className="mt-1 w-full justify-start text-muted-foreground"
            onClick={() => useUiStore.getState().setPalette({ mode: "all" })}
          >
            <Search />
            {t("palette.open")}
            <Kbd binding={paletteKey} className="ml-auto" />
          </Button>
        )}
      </div>

      <StudyNav collapsed={collapsed} {...(onNavigate ? { onNavigate } : {})} />

      <ScrollArea className="min-h-0 flex-1">
        <WorkspaceList collapsed={collapsed} {...(onNavigate ? { onNavigate } : {})} />
      </ScrollArea>

      <div
        className={cn(
          "flex shrink-0 items-center border-t p-2",
          collapsed ? "flex-col gap-1" : "justify-between pl-4",
        )}
      >
        {collapsed ? (
          <LogoMark className="my-2 size-4 text-muted-foreground" />
        ) : (
          <span className="text-xs text-muted-foreground">{t("app.stage")}</span>
        )}
        <div className={cn("flex items-center", collapsed && "flex-col gap-1")}>
          <Tooltip>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={t("settings.title")}
                onClick={() => openSettings(true)}
              >
                <Settings />
              </Button>
            </TooltipTrigger>
            <TooltipContent side={collapsed ? "right" : "top"}>
              {t("settings.title")}
            </TooltipContent>
          </Tooltip>
          <ThemeMenu />
        </div>
      </div>
      <NewWorkspaceDialog open={creating} onOpenChange={setCreating} />
    </aside>
  );
}

/** Review (with today's due count) and Stats; the active one shows in the main panel. */
function StudyNav({ collapsed, onNavigate }: { collapsed: boolean; onNavigate?: () => void }) {
  const view = useUiStore((s) => s.mainView);
  const setView = useUiStore((s) => s.setMainView);
  const { data } = useOverview();
  const due = data ? data.today.due : 0;
  const items: { id: "review" | "stats"; label: string; Icon: LucideIcon; count?: number }[] = [
    { id: "review", label: t("nav.review"), Icon: GalleryVerticalEnd, count: due },
    { id: "stats", label: t("nav.stats"), Icon: ChartColumn },
  ];
  return (
    <nav
      aria-label={t("nav.primary")}
      className={cn("space-y-0.5 pb-1", collapsed ? "flex flex-col items-center px-2" : "px-3")}
    >
      {items.map(({ id, label, Icon, count }) => {
        const active = view === id;
        const go = () => {
          setView(active ? "canvas" : id);
          onNavigate?.();
        };
        return collapsed ? (
          <Tooltip key={id}>
            <TooltipTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                aria-label={label}
                aria-current={active ? "page" : undefined}
                className={cn(active && "bg-sidebar-accent")}
                onClick={go}
              >
                <Icon />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{label}</TooltipContent>
          </Tooltip>
        ) : (
          <button
            key={id}
            type="button"
            aria-current={active ? "page" : undefined}
            onClick={go}
            className={cn(
              "flex h-8 w-full items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-[3px] focus-visible:ring-ring/50 [&_svg]:size-4 [&_svg]:text-muted-foreground",
              active && "bg-sidebar-accent font-medium",
            )}
          >
            <Icon />
            <span className="flex-1 truncate">{label}</span>
            {count ? (
              <span className="text-xs text-muted-foreground tabular-nums">{count}</span>
            ) : null}
          </button>
        );
      })}
    </nav>
  );
}

export function WorkspaceList({
  collapsed = false,
  onNavigate,
  large = false,
}: {
  collapsed?: boolean;
  onNavigate?: () => void;
  /** Phone: 44 px rows. */
  large?: boolean;
}) {
  const structure = useSubjectStructure();
  if (structure.data)
    return (
      <SubjectTree
        structure={structure.data}
        collapsed={collapsed}
        onNavigate={onNavigate}
        large={large}
      />
    );
  return <LegacyWorkspaceList collapsed={collapsed} onNavigate={onNavigate} large={large} />;
}

function LegacyWorkspaceList({
  collapsed,
  onNavigate,
  large,
}: {
  collapsed: boolean;
  onNavigate?: () => void;
  large: boolean;
}) {
  const { data, isLoading, error } = useWorkspaces();
  const { workspace } = useActiveWorkspace();
  const setWorkspace = useUiStore((s) => s.setWorkspace);

  if (isLoading) {
    return (
      <div className={cn("space-y-2 py-3", collapsed ? "px-2" : "px-3")} aria-busy="true">
        {[0, 1, 2].map((i) => (
          <Skeleton key={i} className="h-8 w-full" />
        ))}
      </div>
    );
  }
  if (error) {
    return collapsed ? null : (
      <p role="alert" className="px-5 py-3 text-[13px] text-muted-foreground">
        {t("sidebar.error")}
      </p>
    );
  }
  if (!data?.length) {
    return collapsed ? null : (
      <div className="px-3 py-3">
        <p className="px-2 text-[13px] leading-relaxed text-muted-foreground">
          {t("sidebar.empty")}
        </p>
      </div>
    );
  }
  return (
    <nav aria-label={t("sidebar.workspaces")} className={cn("py-3", collapsed ? "px-2" : "px-3")}>
      {!collapsed && !large && (
        <h2 className="px-2 pb-2 text-xs font-medium tracking-normal text-muted-foreground">
          {t("sidebar.workspaces")}
        </h2>
      )}
      <ul className="space-y-0.5">
        {data.map((w) => {
          const active = w.id === workspace?.id;
          return (
            <li key={w.id}>
              {collapsed ? (
                <Tooltip>
                  <TooltipTrigger asChild>
                    <Button
                      variant="ghost"
                      size="icon"
                      aria-label={w.name}
                      aria-current={active ? "true" : undefined}
                      className={cn(active && "bg-sidebar-accent")}
                      onClick={() => {
                        setWorkspace(w.id);
                        onNavigate?.();
                      }}
                    >
                      <WorkspaceTile color={w.color} />
                    </Button>
                  </TooltipTrigger>
                  <TooltipContent side="right">{w.name}</TooltipContent>
                </Tooltip>
              ) : (
                <button
                  type="button"
                  aria-current={active ? "true" : undefined}
                  onClick={() => {
                    setWorkspace(w.id);
                    onNavigate?.();
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-md px-2 text-left text-sm outline-none hover:bg-sidebar-accent focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    large ? "h-11" : "h-8",
                    active && "bg-sidebar-accent font-medium",
                  )}
                >
                  <WorkspaceTile color={w.color} />
                  <span className="truncate">{w.name}</span>
                </button>
              )}
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
