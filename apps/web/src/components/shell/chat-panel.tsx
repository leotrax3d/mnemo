import { ArrowUp, Menu, MessageSquare, Paperclip } from "lucide-react";
import { useState } from "react";
import { EmptyState } from "@/components/empty-state";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { ScrollArea } from "@/components/ui/scroll-area";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

interface ChatPanelProps {
  /** Shown on tablet, where the sidebar lives in a Sheet. */
  onOpenSidebar?: () => void;
  /** Hide the header (the phone layout renders its own). */
  showHeader?: boolean;
  className?: string;
}

export function ChatPanel({ onOpenSidebar, showHeader = true, className }: ChatPanelProps) {
  const [draft, setDraft] = useState("");

  return (
    <section aria-label={t("chat.title")} className={cn("flex h-full min-w-0 flex-col", className)}>
      {showHeader && (
        <header className="flex h-14 shrink-0 items-center gap-2 border-b px-4">
          {onOpenSidebar && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onOpenSidebar}
              aria-label={t("sidebar.open")}
            >
              <Menu />
            </Button>
          )}
          <h1 className="text-sm">{t("chat.title")}</h1>
          <AgentBadge className="ml-auto" />
        </header>
      )}

      <ScrollArea className="min-h-0 flex-1">
        <EmptyState
          icon={MessageSquare}
          title={t("chat.emptyTitle")}
          description={t("chat.emptyBody")}
          className="py-16"
        />
      </ScrollArea>

      <form className="shrink-0 p-4 pt-0" onSubmit={(e) => e.preventDefault()}>
        <div className="rounded-xl border bg-background p-2 focus-within:ring-[3px] focus-within:ring-ring/50">
          <Textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder={t("chat.placeholder")}
            aria-label={t("chat.placeholder")}
            rows={2}
            className="min-h-0 resize-none border-0 bg-transparent px-2 shadow-none focus-visible:ring-0 dark:bg-transparent"
          />
          <div className="flex items-center gap-2 pt-1">
            <Button
              type="button"
              variant="outline"
              size="icon-sm"
              className="pointer-coarse:size-11"
              aria-label={t("chat.attach")}
            >
              <Paperclip />
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full font-normal pointer-coarse:h-11"
            >
              {t("chat.chipFlashcards")}
            </Button>
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="rounded-full font-normal pointer-coarse:h-11"
            >
              {t("chat.chipMindmap")}
            </Button>
            <Tooltip>
              <TooltipTrigger asChild>
                {/* The wrapper keeps the tooltip reachable while the button is disabled. */}
                <span className="ml-auto rounded-md" tabIndex={0}>
                  <Button
                    type="submit"
                    size="icon-sm"
                    className="pointer-coarse:size-11"
                    disabled
                    aria-label={t("chat.send")}
                  >
                    <ArrowUp />
                  </Button>
                </span>
              </TooltipTrigger>
              <TooltipContent>{t("chat.sendDisabled")}</TooltipContent>
            </Tooltip>
          </div>
        </div>
      </form>
    </section>
  );
}

export function AgentBadge({ className }: { className?: string }) {
  return (
    <Badge variant="outline" className={cn("gap-1.5 font-normal text-muted-foreground", className)}>
      <span className="size-1.5 rounded-full bg-muted-foreground/40" aria-hidden="true" />
      {t("chat.noAgent")}
    </Badge>
  );
}
