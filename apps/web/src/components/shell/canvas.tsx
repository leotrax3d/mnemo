import { ArrowLeft, CircleAlert, Layers, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { ObjectPreview } from "@/components/objects/object-preview";
import { QualityBadge } from "@/components/quality-badge";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { useActiveWorkspace, useObject, useObjects } from "@/hooks/use-data";
import { t } from "@/i18n";
import { OBJECT_ICONS, objectMeta } from "@/lib/objects";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

/** Canvas: open learning objects as tabs. `onBack` shows a back button (phone). */
export function Canvas({ className, onBack }: { className?: string; onBack?: () => void }) {
  const { workspace } = useActiveWorkspace();
  const wsId = workspace?.id;
  const tabs = useUiStore((s) => (wsId ? s.tabs[wsId] : undefined));
  const setActive = useUiStore((s) => s.setActiveTab);
  const close = useUiStore((s) => s.closeObject);
  const { data: objects } = useObjects(wsId);
  const ids = tabs?.ids ?? [];
  const active = tabs?.active ?? null;

  return (
    <section
      aria-label={t("canvas.label")}
      className={cn("flex h-full min-w-0 flex-col bg-background", className)}
    >
      <div className="flex h-14 shrink-0 items-end gap-1 border-b px-3 sm:px-6">
        {onBack && (
          <Button
            variant="ghost"
            size="icon"
            className="mb-2 size-11"
            aria-label={t("common.back")}
            onClick={onBack}
          >
            <ArrowLeft />
          </Button>
        )}
        <div
          role="tablist"
          aria-label={t("canvas.tabs")}
          className="flex min-w-0 flex-1 items-end overflow-x-auto"
        >
          {ids.map((id) => {
            const o = objects?.find((x) => x.id === id);
            const selected = id === active;
            return (
              <div
                key={id}
                className={cn(
                  "group flex shrink-0 items-center border-b-2",
                  selected ? "border-foreground" : "border-transparent",
                )}
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={selected}
                  onClick={() => wsId && setActive(wsId, id)}
                  className={cn(
                    "h-12 max-w-48 truncate px-3 text-sm outline-none focus-visible:ring-[3px] focus-visible:ring-ring/50",
                    selected ? "text-foreground" : "text-muted-foreground hover:text-foreground",
                  )}
                >
                  {o?.title ?? t("canvas.untitled")}
                </button>
                <Button
                  variant="ghost"
                  size="icon-xs"
                  aria-label={t("canvas.close", { title: o?.title ?? "" })}
                  onClick={() => wsId && close(wsId, id)}
                  className={cn(
                    "mr-1",
                    !selected && "opacity-0 group-hover:opacity-100 focus-visible:opacity-100",
                  )}
                >
                  <X />
                </Button>
              </div>
            );
          })}
        </div>
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" role="tabpanel">
        {wsId && active ? (
          <ObjectPane wsId={wsId} id={active} />
        ) : (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              icon={Layers}
              title={t("canvas.emptyTitle")}
              description={t("canvas.emptyBody")}
            />
          </div>
        )}
      </div>
    </section>
  );
}

function ObjectPane({ wsId, id }: { wsId: string; id: string }) {
  const { data, isLoading, error } = useObject(wsId, id);
  const { data: objects } = useObjects(wsId);
  const summary = objects?.find((o) => o.id === id);

  if (isLoading) {
    return (
      <div className="space-y-4 px-5 py-8 sm:px-8" aria-busy="true">
        <Skeleton className="h-8 w-64" />
        <Skeleton className="h-4 w-40" />
        <div className="grid gap-4 sm:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-36" />
          ))}
        </div>
      </div>
    );
  }
  if (error || !data) {
    return (
      <EmptyState
        icon={CircleAlert}
        title={t("canvas.errorTitle")}
        description={error?.message ?? t("canvas.errorBody")}
        className="py-24"
      />
    );
  }
  const Icon = OBJECT_ICONS[data.type];
  return (
    <div className="px-5 py-8 sm:px-8">
      <header className="mb-8 flex flex-wrap items-start gap-3">
        <div className="min-w-0 flex-1">
          <h1 className="flex items-center gap-2 text-2xl">
            <Icon
              className="size-5 shrink-0 text-muted-foreground"
              strokeWidth={1.75}
              aria-hidden
            />
            <span className="truncate">{data.title}</span>
          </h1>
          {summary && (
            <p className="mt-1 text-[13px] text-muted-foreground">
              {objectMeta(data.type, summary.itemCount)}
            </p>
          )}
        </div>
        {summary && <QualityBadge score={summary.quality} />}
      </header>
      <ObjectPreview object={data} />
    </div>
  );
}
