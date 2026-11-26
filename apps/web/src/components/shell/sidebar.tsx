import { PanelLeftClose, PanelLeftOpen, Plus } from "lucide-react";
import { Logo, LogoMark } from "@/components/logo";
import { ThemeMenu } from "@/components/theme-menu";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

interface SidebarProps {
  collapsed?: boolean;
  onToggle?: () => void;
  className?: string;
}

/** Workspace sidebar. Expanded: 240 px. Collapsed: a 56 px icon rail. */
export function Sidebar({ collapsed = false, onToggle, className }: SidebarProps) {
  const toggleLabel = collapsed ? t("sidebar.expand") : t("sidebar.collapse");

  return (
    <aside
      aria-label={t("sidebar.workspaces")}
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
              <Button variant="outline" size="icon" aria-label={t("sidebar.newWorkspace")}>
                <Plus />
              </Button>
            </TooltipTrigger>
            <TooltipContent side="right">{t("sidebar.newWorkspace")}</TooltipContent>
          </Tooltip>
        ) : (
          <Button variant="outline" className="w-full justify-start">
            <Plus />
            {t("sidebar.newWorkspace")}
          </Button>
        )}
      </div>

      <ScrollArea className="min-h-0 flex-1">
        {!collapsed && (
          <div className="px-3 py-3">
            <h2 className="px-2 pb-2 text-xs font-medium tracking-normal text-muted-foreground">
              {t("sidebar.workspaces")}
            </h2>
            <p className="px-2 text-[13px] leading-relaxed text-muted-foreground">
              {t("sidebar.empty")}
            </p>
          </div>
        )}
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
        <ThemeMenu />
      </div>
    </aside>
  );
}
