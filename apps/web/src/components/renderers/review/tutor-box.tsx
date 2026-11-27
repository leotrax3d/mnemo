import { Lightbulb, X } from "lucide-react";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";
import type { TutorState } from "./use-tutor";

/**
 * DESIGN.md: an inline muted box headed "Tutor" with a 2-3 sentence explanation and one
 * follow-up question. It only appears when asked for.
 */
export function TutorBox({
  state,
  onClose,
  onRetry,
  context,
  className,
}: {
  state: TutorState;
  onClose: () => void;
  onRetry: () => void;
  /** Shown after the heading, e.g. the missed card's prompt. */
  context?: string | undefined;
  className?: string;
}) {
  const busy = state.status === "loading" || state.status === "streaming";
  return (
    <section
      aria-label={t("tutor.title")}
      aria-busy={busy}
      className={cn("rounded-xl border bg-muted/50 p-4 text-left", className)}
      data-testid="tutor-box"
    >
      <div className="flex items-center gap-2">
        <Lightbulb className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
        <h3 className="text-xs font-medium text-muted-foreground">{t("tutor.title")}</h3>
        {context && (
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">· {context}</span>
        )}
        <Button
          variant="ghost"
          size="icon-sm"
          className="-my-1 ml-auto size-9 shrink-0"
          aria-label={busy ? t("tutor.stop") : t("tutor.close")}
          onClick={onClose}
        >
          <X />
        </Button>
      </div>
      <div className="pt-1" aria-live="polite">
        {state.status === "loading" ? (
          <div className="space-y-2 py-1">
            <span className="sr-only">{t("tutor.thinking")}</span>
            <Skeleton className="h-3.5 w-full" />
            <Skeleton className="h-3.5 w-11/12" />
            <Skeleton className="h-3.5 w-2/3" />
          </div>
        ) : state.status === "error" ? (
          <div className="space-y-2" role="alert">
            <p className="text-[13px] font-medium">{t("tutor.errorTitle")}</p>
            <p className="text-[13px] text-muted-foreground">{state.error}</p>
            <Button variant="outline" size="sm" onClick={onRetry}>
              {t("common.retry")}
            </Button>
          </div>
        ) : (
          <Markdown size="sm" className="text-foreground">
            {state.text}
          </Markdown>
        )}
      </div>
    </section>
  );
}
