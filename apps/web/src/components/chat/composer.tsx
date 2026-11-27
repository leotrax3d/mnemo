import type { ChatAction } from "@mnemo/core";
import { ArrowUp, FileUp, Paperclip, Square, X } from "lucide-react";
import { useRef, useState, type DragEvent, type KeyboardEvent } from "react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { t } from "@/i18n";
import { cn } from "@/lib/utils";

const CHIPS: { action: ChatAction; label: "chat.chipFlashcards" | "chat.chipMindmap" }[] = [
  { action: "make-flashcards", label: "chat.chipFlashcards" },
  { action: "make-mindmap", label: "chat.chipMindmap" },
];

interface ComposerProps {
  running: boolean;
  /** Why sending is impossible right now (no agent ready, no workspace). */
  blockedReason: string | null;
  onSend: (msg: { text: string; action?: ChatAction }) => Promise<boolean>;
  onStop: () => void;
}

/**
 * Message box with chips, send/stop and an attachment drop zone. Attachments are UI only until
 * ingest lands (Phase 6): dropped files are listed but not uploaded or sent.
 */
export function Composer({ running, blockedReason, onSend, onStop }: ComposerProps) {
  const [draft, setDraft] = useState("");
  const [files, setFiles] = useState<string[]>([]);
  const [dragging, setDragging] = useState(false);
  const [sending, setSending] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const busy = running || sending;
  const canSend = !busy && !blockedReason;

  const send = async (action?: ChatAction) => {
    if (!canSend || (!draft.trim() && !action)) return;
    setSending(true);
    const ok = await onSend({ text: draft.trim(), ...(action ? { action } : {}) });
    setSending(false);
    if (ok) setDraft("");
  };

  const onKey = (e: KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      void send();
    }
  };

  const addFiles = (list: FileList | null) => {
    if (!list?.length) return;
    setFiles((cur) => [...new Set([...cur, ...Array.from(list, (f) => f.name)])].slice(0, 10));
  };

  const onDrop = (e: DragEvent) => {
    e.preventDefault();
    setDragging(false);
    addFiles(e.dataTransfer.files);
  };

  const sendButton = (
    <Button
      type="submit"
      size="icon-sm"
      className="pointer-coarse:size-11"
      disabled={!canSend || !draft.trim()}
      aria-label={t("chat.send")}
    >
      <ArrowUp />
    </Button>
  );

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
          if (e.dataTransfer.types.includes("Files")) {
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
        {files.length > 0 && (
          <div className="flex flex-wrap items-center gap-1.5 px-1 pb-1.5">
            {files.map((f) => (
              <Badge key={f} variant="secondary" className="gap-1 pr-1 font-normal">
                <Paperclip className="size-3" aria-hidden />
                <span className="max-w-40 truncate">{f}</span>
                <button
                  type="button"
                  className="rounded-sm p-0.5 outline-none hover:bg-background focus-visible:ring-2 focus-visible:ring-ring/50"
                  aria-label={t("chat.removeFile", { name: f })}
                  onClick={() => setFiles((cur) => cur.filter((x) => x !== f))}
                >
                  <X className="size-3" />
                </button>
              </Badge>
            ))}
            <span className="text-xs text-muted-foreground">{t("chat.attachSoon")}</span>
          </div>
        )}
        <Textarea
          value={draft}
          onChange={(e) => setDraft(e.target.value)}
          onKeyDown={onKey}
          placeholder={t("chat.placeholder")}
          aria-label={t("chat.placeholder")}
          rows={2}
          maxLength={20_000}
          className="max-h-48 min-h-0 resize-none border-0 bg-transparent px-2 shadow-none focus-visible:ring-0 dark:bg-transparent"
        />
        <input
          ref={input}
          type="file"
          multiple
          hidden
          accept=".pdf,image/*,.md,.txt"
          onChange={(e) => {
            addFiles(e.target.files);
            e.target.value = "";
          }}
        />
        <div className="flex items-center gap-2 pt-1">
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
            ) : blockedReason ? (
              <Tooltip>
                <TooltipTrigger asChild>
                  {/* The wrapper keeps the tooltip reachable while the button is disabled. */}
                  <span className="inline-flex rounded-md" tabIndex={0}>
                    {sendButton}
                  </span>
                </TooltipTrigger>
                <TooltipContent>{blockedReason}</TooltipContent>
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
