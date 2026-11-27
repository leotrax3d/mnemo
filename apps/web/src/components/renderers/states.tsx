import type { ObjectType } from "@mnemo/core";
import { CircleAlert, RotateCw } from "lucide-react";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { RendererPage } from "./object-header";

function HeaderSkeleton() {
  return (
    <div className="mb-8 space-y-2">
      <Skeleton className="h-8 w-64 max-w-full" />
      <Skeleton className="h-4 w-40" />
    </div>
  );
}

/** Loading placeholder shaped like the renderer that will appear. */
export function RendererSkeleton({ type }: { type?: ObjectType | undefined }) {
  return (
    <RendererPage>
      <div aria-busy="true" aria-label={t("common.loading")}>
        <HeaderSkeleton />
        {type === "deck" || type === undefined ? (
          <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-40 rounded-xl" />
            ))}
          </div>
        ) : type === "vocab" ? (
          <div className="space-y-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : type === "mindmap" ? (
          <Skeleton className="h-[420px] rounded-xl" />
        ) : type === "sheet" ? (
          <div className="max-w-[720px] space-y-3">
            <Skeleton className="h-6 w-1/2" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-11/12" />
            <Skeleton className="h-4 w-4/5" />
            <Skeleton className="mt-6 h-6 w-1/3" />
            <Skeleton className="h-4 w-full" />
            <Skeleton className="h-4 w-3/4" />
          </div>
        ) : type === "quiz" ? (
          <div className="mx-auto max-w-xl space-y-3">
            <Skeleton className="h-2 w-full" />
            <Skeleton className="h-7 w-3/4" />
            {[0, 1, 2, 3].map((i) => (
              <Skeleton key={i} className="h-12" />
            ))}
          </div>
        ) : (
          <div className="mx-auto max-w-3xl space-y-4">
            <Skeleton className="aspect-video rounded-xl" />
            <Skeleton className="h-5 w-1/3" />
            <Skeleton className="h-4 w-2/3" />
          </div>
        )}
      </div>
    </RendererPage>
  );
}

/** Object could not be loaded or is invalid on disk. */
export function RendererError({ message, onRetry }: { message: string; onRetry?: () => void }) {
  return (
    <EmptyState
      icon={CircleAlert}
      title={t("canvas.errorTitle")}
      description={message}
      className="py-24"
      action={
        onRetry && (
          <Button variant="outline" size="sm" onClick={onRetry}>
            <RotateCw />
            {t("common.retry")}
          </Button>
        )
      }
    />
  );
}
