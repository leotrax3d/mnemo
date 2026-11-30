import { useUiStore } from "@/stores/ui";
import { SUPPORTED_UPLOADS, type ChatAction, type IngestJobDto } from "@mnemo/core";
import { ArrowUp, FileUp, Paperclip, Square, X } from "lucide-react";
import { useRef, useState, type ClipboardEvent, type DragEvent, type KeyboardEvent } from "react";
import { toast } from "sonner";
import { IngestJobRow } from "@/components/chat/ingest-job";
import { SlashActions } from "@/components/chat/slash-actions";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import {
  cancelJob,
  classifyPaste,
  ingestText,
  ingestUrl,
  isActive,
  readySources,
  rejectFile,
  uploadFile,
} from "@/lib/ingest";
import { cn } from "@/lib/utils";
import { useIngest } from "@/stores/ingest";

const CHIPS: { action: ChatAction; label: "chat.chipFlashcards" | "chat.chipMindmap" }[] = [
  { action: "make-flashcards", label: "chat.chipFlashcards" },
  { action: "make-mindmap", label: "chat.chipMindmap" },
];

const MAX_ATTACHED = 10;

interface ComposerProps {
  wsId: string;
  sessionId: string | null;
  running: boolean;
  /** Why sending is impossible right now (no agent ready, no workspace). */
  blockedReason: string | null;
  onSend: (msg: { text: string; action?: ChatAction; sources?: string[] }) => Promise<boolean>;
  onStop: () => void;
  onOpen: (objectId: string) => void;
}

/**
 * Message box with chips, send/stop and attachments. Dropped, picked or pasted files, pasted
 * links and very long pasted text are ingested right away; each shows as a job row with
 * progress. Finished sources go out with the next message (or chip) as source ids.
 */
export function Composer({
  wsId,
  sessionId,
  running,
  blockedReason,
  onSend,
  onStop,
  onOpen,
}: ComposerProps) {
  const [draft, setDraft] = useState("");
  const [action, setAction] = useState<ChatAction>();
  const [slashOpen, setSlashOpen] = useState(false);
  const typedSlash = useRef(false);
  const editor = useRef<HTMLTextAreaElement>(null);
  const setFeynman = useUiStore((s) => s.setFeynman);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const attachedIds = useIngest((s) => s.attached[wsId]);
  const allJobs = useIngest((s) => s.jobs);
  const { upsert, attach, detach, clear } = useIngest.getState();
  const jobs = (attachedIds ?? []).map((id) => allJobs[id]).filter((j): j is IngestJobDto => !!j);
  const reading = jobs.some(isActive);
  const sources = readySources(jobs);
  const busy = running || sending;
  const canSend = !busy && !blockedReason && !reading;

  const track = async (start: Promise<IngestJobDto>) => {
    try {
      const job = await start;
      upsert(job);
      attach(wsId, job.id);
    } catch (e) {
      toast.error((e as Error).message);
    }
  };

  const addFiles = (list: FileList | File[] | null) => {
    const files = Array.from(list ?? []);
    for (const f of files) {
      if ((useIngest.getState().attached[wsId]?.length ?? 0) >= MAX_ATTACHED) break;
      const why = rejectFile(f);
      if (why) toast.error(why);
      else void track(uploadFile(wsId, f, sessionId));
    }
  };

  const send = async (nextAction = action) => {
    if (!canSend || (!draft.trim() && !nextAction && sources.length === 0)) return;
    setSending(true);
    const ok = await onSend({
      text: draft.trim(),
      ...(nextAction ? { action: nextAction } : {}),
      ...(sources.length ? { sources } : {}),
    });
    setSending(false);
    if (ok) {
      setDraft("");
      setAction(undefined);
      clear(wsId);
    }
  };

  const remove = (job: IngestJobDto) => {
    if (isActive(job)) void cancelJob(wsId, job.id).catch(() => undefined);
    detach(wsId, job.id);
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const onPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
    const files = Array.from(e.clipboardData.files);
    if (files.length) {
      e.preventDefault();
      addFiles(files);
      return;
    }
    const text = e.clipboardData.getData("text/plain");
    const kind = classifyPaste(text);
    if (kind?.kind === "url") {
      e.preventDefault();
      void track(ingestUrl(wsId, kind.url, sessionId));
    } else if (kind?.kind === "long-text") {
      e.preventDefault();
      void track(ingestText(wsId, text, sessionId));
      toast(t("ingest.addedText"));
    }
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    if (e.dataTransfer.files.length) {
      addFiles(e.dataTransfer.files);
      return;
    }
    const url = classifyPaste(e.dataTransfer.getData("text/uri-list").split("\n")[0] ?? "");
    if (url?.kind === "url") void track(ingestUrl(wsId, url.url, sessionId));
  };

  const hasContent = Boolean(draft.trim() || action) || sources.length > 0;
  const sendButton = (
    <Button
      type="submit"
      size="icon-sm"
      className="pointer-coarse:size-11"
      disabled={!canSend || !hasContent}
      aria-label={t("chat.send")}
    >
      <ArrowUp />
    </Button>
  );
  const reason = blockedReason ?? (reading ? t("chat.waitForFiles") : null);

  return (
    <form
      className="shrink-0 p-4 pt-0"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <div
        onDragOver={(e) => {
          const types = e.dataTransfer.types;
          if (types.includes("Files") || types.includes("text/uri-list")) {
            e.preventDefault();
            setDragging(true);
          }
        }}
        onDragLeave={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDragging(false);
        }}
        onDrop={onDrop}
        data-dragging={dragging}
        className={cn(
          "relative rounded-xl border bg-background p-2 focus-within:ring-[3px] focus-within:ring-ring/50",
          dragging && "border-dashed border-foreground/40",
        )}
      >
        {dragging && (
          <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 rounded-xl bg-background/95 text-center">
            <FileUp className="size-5 text-muted-foreground" aria-hidden />
            <p className="text-sm">{t("chat.dropTitle")}</p>
            <p className="text-xs text-muted-foreground">{t("chat.dropBody")}</p>
          </div>
        )}
        {jobs.length > 0 && (
          <ul className="space-y-1.5 pb-1.5" aria-label={t("ingest.tray")}>
            {jobs.map((j) => (
              <li key={j.id}>
                <IngestJobRow job={j} onRemove={() => remove(j)} onOpen={onOpen} />
              </li>
            ))}
          </ul>
        )}
        {action && (
          <div className="flex items-center gap-1 px-2" role="status">
            <span className="text-sm text-muted-foreground">{t(`action.${action}`)}</span>
            <Button
              type="button"
              variant="ghost"
              size="icon-sm"
              className="pointer-coarse:size-11"
              aria-label={t("chat.removeAction", { action: t(`action.${action}`) })}
              onClick={() => {
                setAction(undefined);
                editor.current?.focus();
              }}
            >
              <X />
            </Button>
          </div>
        )}
        <Textarea
          ref={editor}
          value={draft}
          onChange={(e) => {
            const value = e.target.value;
            setDraft(value);
            if (
              value === "/" &&
              !(e.nativeEvent instanceof InputEvent && e.nativeEvent.isComposing)
            ) {
              typedSlash.current = true;
              setSlashOpen(true);
            }
          }}
          onKeyDown={onKey}
          onPaste={onPaste}
          placeholder={t("chat.placeholder")}
          aria-label={t("chat.placeholder")}
          data-composer-input
          rows={2}
          maxLength={20_000}
          className="max-h-48 min-h-0 resize-none border-0 bg-transparent px-2 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept={SUPPORTED_UPLOADS}
          data-testid="file-input"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="flex flex-wrap items-center gap-2 pt-1">
          <Button
            type="button"
            variant="outline"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-label={t("chat.attach")}
            onClick={() => input.current?.click()}
          >
            <Paperclip />
          </Button>
          <SlashActions
            open={slashOpen}
            onOpenChange={setSlashOpen}
            onCloseAutoFocus={(e) => {
              if (!typedSlash.current) return;
              typedSlash.current = false;
              e.preventDefault();
              editor.current?.focus();
            }}
            onSelect={(selected) => {
              if (typedSlash.current) setDraft("");
              typedSlash.current = true;
              setAction(selected);
              setSlashOpen(false);
            }}
          />
          {CHIPS.map((c) => (
            <Button
              key={c.action}
              type="button"
              variant="outline"
              size="sm"
              disabled={!canSend}
              onClick={() => void send(c.action)}
              className="rounded-full font-normal pointer-coarse:h-11"
            >
              {t(c.label)}
            </Button>
          ))}
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => setFeynman({ wsId, topic: "" })}
            className="rounded-full font-normal pointer-coarse:h-11"
          >
            {t("feynman.open")}
          </Button>
          <div className="ml-auto">
            {running ? (
              <Button
                type="button"
                variant="outline"
                size="icon-sm"
                className="pointer-coarse:size-11"
                aria-label={t("chat.stop")}
                onClick={onStop}
              >
                <Square className="fill-current" />
              </Button>
            ) : reason ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* The wrapper keeps the tooltip reachable while the button is disabled. */}
                  <span className="inline-flex rounded-md" tabIndex={0}>
                    {sendButton}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{reason}</TooltipContent>
              </Tooltip>
            ) : (
              sendButton
            )}
          </div>
        </div>
      </div>
    </form>
  );
}
