import { Layers } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

/**
 * Canvas: open learning objects render here as tabs (shadcn Tabs, line variant).
 * Phase 0 has no objects yet, so the tab strip is empty and the empty state shows.
 */
export function Canvas({ className }: { className?: string }) {
  return (
    <section
      aria-label={t("canvas.label")}
      className={cn("flex h-full min-w-0 flex-col bg-background", className)}
    >
      <div role="tablist" aria-label={t("canvas.tabs")} className="h-14 shrink-0 border-b px-6" />
      <div className="flex min-h-0 flex-1 items-center justify-center">
        <EmptyState
          icon={Layers}
          title={t("canvas.emptyTitle")}
          description={t("canvas.emptyBody")}
        />
      </div>
    </section>
  );
}
