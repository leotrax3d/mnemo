import { ConfusionSuggestions } from "@/components/study/learning-aids";
import type { LearningObject, ObjectSummary, WorkspaceColor } from "@mnemo/core";
import { ArrowLeft, Layers, Plus, X } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { QualityBadge } from "@/components/quality-badge";
import { ObjectHistoryDialog } from "@/components/renderers/object-history-dialog";
import { ObjectView } from "@/components/renderers/object-view";
import { RendererError, RendererSkeleton } from "@/components/renderers/states";
import { PluginObjectsButton } from "@/components/settings/plugins";
import { Button } from "@/components/ui/button";
import { useActiveWorkspace, useObject, useObjects } from "@/hooks/use-data";
import { useRestEnv } from "@/hooks/use-rest-env";
import { t } from "@/i18n";
import { objectMeta, workspaceHue } from "@/lib/objects";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

/** Canvas: open learning objects as tabs. `onBack` shows a back button (phone). */
export function Canvas({ className, onBack }: { className?: string; onBack?: () => void }) {
  const { workspace } = useActiveWorkspace();
  const wsId = workspace?.id;
  const tabs = useUiStore((s) => (wsId ? s.tabs[wsId] : undefined));
  const setActive = useUiStore((s) => s.setActiveTab);
  const close = useUiStore((s) => s.closeObject);
  const newObject = useUiStore((s) => s.setNewObject);
  const { data: objects } = useObjects(wsId);
  const ids = tabs?.ids ?? [];
  const active = tabs?.active ?? null;

  return (
    <section
      aria-label={t("canvas.label")}
      data-canvas-subject={wsId}
      data-canvas-object={active ?? undefined}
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
        {wsId && active && (
          <ObjectHistoryDialog
            key={wsId + "/" + active}
            subject={wsId}
            object={active}
            title={objects?.find(({ id }) => id === active)?.title}
          />
        )}
        {wsId && (
          <div className="mb-2">
            <PluginObjectsButton workspace={wsId} />
          </div>
        )}
        {wsId && (
          <Button
            variant="ghost"
            size="icon"
            className="mb-2 size-9 shrink-0 text-muted-foreground"
            aria-label={t("newObject.title")}
            title={t("newObject.title")}
            onClick={() => newObject({})}
          >
            <Plus />
          </Button>
        )}
      </div>
      <div className="min-h-0 flex-1 overflow-y-auto" role="tabpanel">
        {wsId && active ? (
          <ObjectPane wsId={wsId} id={active} color={workspace?.color} />
        ) : (
          <div className="flex h-full flex-col items-center justify-center gap-6 p-6">
            {wsId && <ConfusionSuggestions wsId={wsId} className="w-full max-w-md" />}
            <EmptyState
              icon={Layers}
              title={t("canvas.emptyTitle")}
              description={t("canvas.emptyBody")}
              action={
                wsId ? (
                  <Button variant="outline" size="sm" onClick={() => newObject({})}>
                    <Plus />
                    {t("newObject.title")}
                  </Button>
                ) : undefined
              }
            />
          </div>
        )}
      </div>
    </section>
  );
}

function ObjectPane({ wsId, id, color }: { wsId: string; id: string; color?: WorkspaceColor }) {
  const { data, isLoading, error, refetch } = useObject(wsId, id);
  const { data: objects } = useObjects(wsId);
  const summary = objects?.find((o) => o.id === id);

  if (isLoading) return <RendererSkeleton type={summary?.type} />;
  if (error || !data) {
    return (
      <RendererError
        message={error?.message ?? t("canvas.errorBody")}
        onRetry={() => void refetch()}
      />
    );
  }
  return <LoadedObject key={data.id} wsId={wsId} object={data} summary={summary} color={color} />;
}

function LoadedObject({
  wsId,
  object,
  summary,
  color,
}: {
  wsId: string;
  object: LearningObject;
  summary: ObjectSummary | undefined;
  color?: WorkspaceColor;
}) {
  const env = useRestEnv(wsId, object);
  return (
    <ObjectView
      object={object}
      env={env}
      header={{
        exportBase: `/api/workspaces/${wsId}/objects/${object.id}/export`,
        ...(color ? { workspaceHue: workspaceHue(color) } : {}),
        ...(summary ? { meta: objectMeta(object.type, summary.itemCount) } : {}),
        ...(summary ? { badge: <QualityBadge score={summary.quality} /> } : {}),
      }}
    />
  );
}
