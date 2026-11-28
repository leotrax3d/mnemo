import type { ObjectSummary, TranscriptEntry } from "@mnemo/core";
import { CircleAlert, FileText, Paperclip } from "lucide-react";
import { ProgressStatus } from "@/components/chat/progress-status";
import { ToolChip } from "@/components/chat/tool-chip";
import { t } from "@/i18n";
import { agentProgress } from "@/lib/chat-progress";
import { MAX_ANIMATED_ITEMS } from "@/lib/motion";
import { isMnemoTool, type AssistantView } from "@/lib/chat-view";

export function UserMessage({ entry }: { entry: Extract<TranscriptEntry, { kind: "user" }> }) {
  const label = entry.action ? t(`action.${entry.action}`) : null;
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] space-y-1.5 rounded-xl bg-muted px-4 py-2.5 text-sm leading-relaxed">
        {label && <p className="text-xs font-medium text-muted-foreground">{label}</p>}
        {entry.text && <p className="break-words whitespace-pre-wrap">{entry.text}</p>}
        {entry.sources?.map((s) => (
          <p key={s.id} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <FileText className="size-3.5 shrink-0" aria-hidden />
            <span className="truncate">{s.title}</span>
          </p>
        ))}
        {entry.attachments?.map((a) => (
          <p key={a} className="flex items-center gap-1.5 text-xs text-muted-foreground">
            <Paperclip className="size-3.5" aria-hidden />
            {a}
          </p>
        ))}
      </div>
    </div>
  );
}

export function AssistantMessage({
  view,
  objects,
  onOpen,
}: {
  view: AssistantView;
  objects: ObjectSummary[] | undefined;
  onOpen: (id: string) => void;
}) {
  const visible = view.parts.filter(
    (p) => p.type === "text" || isMnemoTool(view.tools[p.id]?.name ?? ""),
  );
  const progress = agentProgress(view);
  const live = view.running !== undefined;
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      {visible.map((part, index) => {
        if (part.type === "text")
          return (
            <p key={`t${index}`} className="break-words whitespace-pre-wrap">
              {part.text}
            </p>
          );
        const call = view.tools[part.id];
        if (!call) return null;
        return (
          <ToolChip
            key={part.id}
            call={call}
            object={objects?.find((object) => object.id === call.objectId)}
            onOpen={onOpen}
            running={view.running === true}
            animate={live && index < MAX_ANIMATED_ITEMS}
            active={progress?.activeCallId === call.id}
          />
        );
      })}
      {progress && <ProgressStatus progress={progress} />}
      {view.errors.map((e, i) => (
        <p
          key={i}
          role="alert"
          className="flex items-start gap-2 rounded-lg border border-red-200 px-3 py-2 text-[13px] text-red-700 dark:border-red-900 dark:text-red-300"
        >
          <CircleAlert className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          <span className="break-words">{e}</span>
        </p>
      ))}
      {view.interrupted && <p className="text-xs text-muted-foreground">{t("chat.stopped")}</p>}
    </div>
  );
}
