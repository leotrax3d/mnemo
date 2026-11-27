import type { ObjectSummary, ToolCallDto } from "@mnemo/core";
import { CircleAlert, LoaderCircle, Wrench } from "lucide-react";
import { t } from "@/i18n";
import { OBJECT_ICONS, objectMeta } from "@/lib/objects";
import { cn } from "@/lib/utils";

/**
 * A tool call in the transcript. Calls that created or changed an object render as a quiet
 * bordered row (type icon, title, "Deck · 24 cards", Open); everything else as one muted line.
 */
export function ToolChip({
  call,
  object,
  onOpen,
}: {
  call: ToolCallDto;
  object: ObjectSummary | undefined;
  onOpen: (id: string) => void;
}) {
  if (call.objectId && object) {
    const Icon = OBJECT_ICONS[object.type];
    return (
      <button
        type="button"
        onClick={() => onOpen(object.id)}
        aria-label={t("chat.openObject", { title: object.title })}
        className="group flex w-full items-center gap-3 rounded-xl border bg-background p-3 text-left transition-colors duration-150 outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
      >
        <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
          <Icon className="size-4" aria-hidden />
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-sm font-medium">{object.title}</span>
          <span className="block text-xs text-muted-foreground">
            {objectMeta(object.type, object.itemCount)}
          </span>
        </span>
        <span className="shrink-0 text-[13px] text-muted-foreground group-hover:text-foreground">
          {t("chat.open")}
        </span>
      </button>
    );
  }
  const pending = call.ok === undefined;
  const failed = call.ok === false;
  return (
    <p
      className={cn(
        "flex items-start gap-2 text-xs text-muted-foreground",
        failed && "text-red-600 dark:text-red-400",
      )}
    >
      {pending ? (
        <LoaderCircle className="mt-px size-3.5 shrink-0 motion-safe:animate-spin" aria-hidden />
      ) : failed ? (
        <CircleAlert className="mt-px size-3.5 shrink-0" aria-hidden />
      ) : (
        <Wrench className="mt-px size-3.5 shrink-0" aria-hidden />
      )}
      <span className="min-w-0 break-words">
        <span className="font-mono">{call.name}</span>
        {failed && call.summary ? ` · ${call.summary}` : ""}
      </span>
    </p>
  );
}
