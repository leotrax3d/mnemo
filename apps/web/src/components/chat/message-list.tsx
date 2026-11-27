import type { ObjectSummary, ToolCallDto, TranscriptEntry } from "@mnemo/core";
import { CircleAlert, FileText, LoaderCircle, Paperclip } from "lucide-react";
import { Fragment } from "react";
import { ToolChip } from "@/components/chat/tool-chip";
import { t } from "@/i18n";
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
  const last = visible.at(-1);
  const waiting = view.running && (!last || last.type === "tool");
  return (
    <div className="space-y-3 text-sm leading-relaxed">
      {visible.map((p, i) => (
        <Fragment key={p.type === "tool" ? p.id : `t${i}`}>
          {p.type === "text" ? (
            <p className="break-words whitespace-pre-wrap">{p.text}</p>
          ) : (
            view.tools[p.id] && (
              <ToolChip
                call={view.tools[p.id] as ToolCallDto}
                object={objects?.find((o) => o.id === view.tools[p.id]?.objectId)}
                onOpen={onOpen}
              />
            )
          )}
        </Fragment>
      ))}
      {waiting && (
        <p className="flex items-center gap-2 text-[13px] text-muted-foreground" role="status">
          <LoaderCircle className="size-3.5 motion-safe:animate-spin" aria-hidden />
          {t("chat.working")}
        </p>
      )}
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
