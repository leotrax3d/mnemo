import type { ObjectSummary, ToolCallDto } from "@mnemo/core";
import { motion, useReducedMotion } from "framer-motion";
import { Check, CircleAlert, Wrench } from "lucide-react";
import { t, type MessageKey } from "@/i18n";
import { toolChipState, type ToolChipState } from "@/lib/chat-progress";
import { MOTION_DURATION, motionEntrance } from "@/lib/motion";
import { OBJECT_ICONS, objectMeta } from "@/lib/objects";
import { cn } from "@/lib/utils";

const STATE_LABEL: Record<ToolChipState, MessageKey> = {
  pending: "chat.toolPending",
  complete: "chat.toolComplete",
  failed: "chat.toolFailed",
  unfinished: "chat.toolUnfinished",
};

function ResultIcon({
  state,
  animate,
  reduced,
}: {
  state: ToolChipState;
  animate: boolean;
  reduced: boolean;
}) {
  const Icon = state === "complete" ? Check : state === "failed" ? CircleAlert : Wrench;
  return (
    <motion.span
      {...motionEntrance(reduced)}
      initial={animate && state === "complete" ? motionEntrance(reduced).initial : false}
      className={cn(
        "inline-flex shrink-0",
        state === "complete" && "text-emerald-700 dark:text-emerald-400",
      )}
      aria-hidden="true"
    >
      <Icon className="size-3.5" />
    </motion.span>
  );
}

/** Reflects the call lifecycle. The object link stays available once its result has arrived. */
export function ToolChip({
  call,
  object,
  onOpen,
  running,
  animate,
  active,
}: {
  call: ToolCallDto;
  object: ObjectSummary | undefined;
  onOpen: (id: string) => void;
  running: boolean;
  animate: boolean;
  active: boolean;
}) {
  const reduced = useReducedMotion() ?? true;
  const state = toolChipState(call, running);
  const entrance = motionEntrance(reduced);
  const icon = <ResultIcon key={state} state={state} animate={animate} reduced={reduced} />;
  const pending = state === "pending";
  const failed = state === "failed";

  const ObjectIcon = object ? OBJECT_ICONS[object.type] : null;
  return (
    <motion.div
      {...entrance}
      initial={animate ? entrance.initial : false}
      data-testid="tool-chip"
      data-state={state}
    >
      {call.objectId && object && ObjectIcon ? (
        <button
          type="button"
          onClick={() => onOpen(object.id)}
          aria-label={t("chat.openObject", { title: object.title })}
          className="group flex w-full items-center gap-3 rounded-xl border bg-background p-3 text-left transition-colors duration-150 outline-none hover:bg-muted/50 focus-visible:ring-[3px] focus-visible:ring-ring/50"
        >
          <span className="flex size-9 shrink-0 items-center justify-center rounded-lg bg-muted text-foreground">
            <ObjectIcon className="size-4" aria-hidden />
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-sm font-medium">{object.title}</span>
            <span className="block text-xs text-muted-foreground">
              {objectMeta(object.type, object.itemCount)}
            </span>
          </span>
          {icon}
          <span className="shrink-0 text-[13px] text-muted-foreground group-hover:text-foreground">
            {t("chat.open")}
          </span>
        </button>
      ) : (
        <p
          className={cn(
            "relative isolate flex items-center gap-2 overflow-hidden rounded-lg border px-2.5 py-1.5 text-xs text-muted-foreground",
            pending && "bg-muted/45",
            failed && "border-red-200 text-red-700 dark:border-red-900 dark:text-red-300",
          )}
        >
          {pending && active && !reduced && (
            <motion.span
              aria-hidden="true"
              data-testid="tool-shimmer"
              className="pointer-events-none absolute inset-y-0 left-0 -z-10 w-full bg-linear-to-r from-transparent via-foreground/10 to-transparent"
              initial={{ x: "-100%" }}
              animate={{ x: "100%" }}
              transition={{ duration: MOTION_DURATION.shimmer, ease: "linear", repeat: Infinity }}
            />
          )}
          {icon}
          <span className="min-w-0 break-words">
            <span className="font-mono">{call.name}</span>
            {failed && call.summary ? ` · ${call.summary}` : ""}
          </span>
          <span className="sr-only">{t(STATE_LABEL[state])}</span>
        </p>
      )}
    </motion.div>
  );
}
