import type { IngestJobDto, IngestJobKind } from "@mnemo/core";
import {
  CircleAlert,
  FileArchive,
  FileText,
  Globe,
  Image,
  Layers,
  LoaderCircle,
  MonitorPlay,
  X,
  type LucideIcon,
} from "lucide-react";
import { Button } from "@/components/ui/button";
import { Progress } from "@/components/ui/progress";
import { t } from "@/i18n";
import { isActive, jobMeta, jobPercent, jobTitle } from "@/lib/ingest";
import { cn } from "@/lib/utils";

const ICONS: Record<IngestJobKind, LucideIcon> = {
  pdf: FileText,
  image: Image,
  web: Globe,
  youtube: MonitorPlay,
  text: FileText,
  markdown: FileText,
  html: Globe,
  docx: FileText,
  anki: Layers,
  notion: FileArchive,
};

/**
 * One ingest job in the chat: a quiet bordered row with the kind icon, title and a meta line that
 * shows progress while running ("Reading page 3 of 20") and the result when done
 * ("PDF · 20 pages · 14 chunks"). Imports that created decks offer "Open".
 */
export function IngestJobRow({
  job,
  onRemove,
  onOpen,
}: {
  job: IngestJobDto;
  onRemove: () => void;
  onOpen: (objectId: string) => void;
}) {
  const Icon = ICONS[job.kind];
  const active = isActive(job);
  const failed = job.status === "error";
  const percent = jobPercent(job);
  const title = jobTitle(job);
  const firstObject = job.objects[0];
  return (
    <div
      className={cn(
        "flex items-center gap-3 rounded-xl border bg-background p-2.5",
        failed && "border-red-200 dark:border-red-900",
      )}
      data-status={job.status}
      aria-busy={active}
    >
      <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-muted">
        {active ? (
          <LoaderCircle className="size-4 motion-safe:animate-spin" aria-hidden />
        ) : failed ? (
          <CircleAlert className="size-4 text-red-600 dark:text-red-400" aria-hidden />
        ) : (
          <Icon className="size-4" aria-hidden />
        )}
      </span>
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[13px] font-medium" title={job.name}>
          {title}
        </span>
        <span
          className={cn(
            "block truncate text-xs text-muted-foreground",
            failed && "text-red-700 dark:text-red-300",
          )}
          role={failed ? "alert" : active ? "status" : undefined}
          title={job.warnings.length ? job.warnings.join("\n") : undefined}
        >
          {jobMeta(job)}
          {!active && !failed && job.warnings.length > 0 && ` · ${job.warnings[0]}`}
        </span>
        {active && (
          <Progress
            // No known total: a full, dimmed bar that pulses instead of a stuck 0 %.
            value={percent ?? 100}
            className={cn("mt-1.5 h-1", percent === null && "opacity-30 motion-safe:animate-pulse")}
            aria-label={job.stage}
          />
        )}
      </span>
      {firstObject && job.status === "done" && (
        <Button
          type="button"
          variant="ghost"
          size="sm"
          className="h-7 px-2 text-[13px] font-normal pointer-coarse:h-11"
          onClick={() => onOpen(firstObject.id)}
        >
          {t("ingest.open")}
        </Button>
      )}
      <Button
        type="button"
        variant="ghost"
        size="icon-sm"
        className="size-7 shrink-0 pointer-coarse:size-11"
        aria-label={t(active ? "ingest.cancel" : "ingest.remove", { name: title })}
        onClick={onRemove}
      >
        <X />
      </Button>
    </div>
  );
}
