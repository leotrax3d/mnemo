import type { ChatAction, ProviderId, SessionDto } from "@mnemo/core";
import {
  FolderPlus,
  Menu,
  MessageSquare,
  PanelRightClose,
  PanelRightOpen,
  Plus,
  TriangleAlert,
} from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { Composer } from "@/components/chat/composer";
import { AssistantMessage, UserMessage } from "@/components/chat/message-list";
import { ProviderPicker } from "@/components/chat/provider-picker";
import { SessionMenu } from "@/components/chat/session-menu";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import { NewWorkspaceDialog } from "@/components/workspace-dialog";
import { useAgentSend } from "@/hooks/use-agent-send";
import { useChatTarget, type ChatTarget } from "@/hooks/use-chat-target";
import { useActiveWorkspace, useObjects, useSession } from "@/hooks/use-data";
import { useSubjectStructure } from "@/hooks/use-subjects";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { viewFromEntry, viewFromLive } from "@/lib/chat-view";
import { cn } from "@/lib/utils";
import { useChatLive } from "@/stores/chat-live";
import { useUiStore } from "@/stores/ui";

interface ChatPanelProps {
  /** Shown on tablet, where the sidebar lives in a Sheet. */
  onOpenSidebar?: () => void;
  /** Hide the header (the phone layout renders its own). */
  showHeader?: boolean;
  canvas?: { open: boolean; toggle: () => void };
  className?: string;
}

/** Active chat of the active workspace: session id, its detail and live state. */
function useActiveChat() {
  const { workspace, loading } = useActiveWorkspace();
  const wsId = workspace?.id;
  const sid = useUiStore((s) => (wsId ? (s.activeSession[wsId] ?? null) : null));
  const detail = useSession(wsId, sid);
  const live = useChatLive((s) => (sid ? s.turns[sid] : undefined));
  return { workspace, loading, wsId, sid, detail, live };
}

/** Picking a provider/model: same provider → change the session's model, else a new chat. */
function usePick(wsId: string | undefined, session: SessionDto | undefined) {
  const setNextChat = useUiStore((s) => s.setNextChat);
  const setActive = useUiStore((s) => s.setActiveSession);
  return async (provider: ProviderId, model: string | null) => {
    if (wsId && session && session.provider === provider) {
      try {
        await api("PATCH", `/workspaces/${wsId}/sessions/${session.id}`, { model });
        await queryClient.invalidateQueries({ queryKey: qk.session(wsId, session.id) });
      } catch (e) {
        toast.error((e as Error).message);
      }
      return;
    }
    setNextChat({ provider, model });
    if (wsId && session) setActive(wsId, null);
  };
}

export function ChatPanel({ onOpenSidebar, showHeader = true, canvas, className }: ChatPanelProps) {
  const subjectMode = Boolean(useSubjectStructure().data);
  const setNewObject = useUiStore((s) => s.setNewObject);
  const { workspace, loading, wsId, sid, detail, live } = useActiveChat();
  const session = detail.data?.session;
  const target = useChatTarget(session);
  const pick = usePick(wsId, session);
  const running = Boolean(live?.running ?? session?.running);

  return (
    <section aria-label={t("chat.title")} className={cn("flex h-full min-w-0 flex-col", className)}>
      {showHeader && (
        <header className="flex h-14 shrink-0 items-center gap-1 border-b px-3">
          {onOpenSidebar && (
            <Button
              variant="ghost"
              size="icon-sm"
              onClick={onOpenSidebar}
              aria-label={subjectMode ? t("subjects.open") : t("sidebar.open")}
            >
              <Menu />
            </Button>
          )}
          <h1 className="truncate px-1 text-sm">{session?.title || t("chat.title")}</h1>
          {wsId && <SessionMenu wsId={wsId} active={session} />}
          <ProviderPicker
            target={target}
            disabled={running}
            onPick={(p, m) => void pick(p, m)}
            className="ml-auto"
          />
          {canvas && !canvas.open && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-label={t("newObject.title")}
              title={t("newObject.title")}
              onClick={() => setNewObject({})}
            >
              <Plus />
            </Button>
          )}
          {canvas && (
            <Button
              variant="ghost"
              size="icon-sm"
              aria-expanded={canvas.open}
              aria-label={t(canvas.open ? "canvas.hide" : "canvas.show")}
              title={t(canvas.open ? "canvas.hide" : "canvas.show")}
              onClick={canvas.toggle}
            >
              {canvas.open ? <PanelRightClose /> : <PanelRightOpen />}
            </Button>
          )}
        </header>
      )}
      {!showHeader && wsId && (
        <div className="flex shrink-0 items-center gap-1 px-3 pb-1">
          <SessionMenu wsId={wsId} active={session} />
          <ProviderPicker
            target={target}
            disabled={running}
            onPick={(p, m) => void pick(p, m)}
            className="ml-auto"
          />
        </div>
      )}
      {loading ? (
        <div className="mx-auto w-full max-w-3xl flex-1 space-y-4 p-4" aria-busy="true">
          <Skeleton className="ml-auto h-12 w-2/3" />
          <Skeleton className="h-20 w-full" />
        </div>
      ) : !workspace ? (
        <NoWorkspace />
      ) : (
        <ChatBody wsId={workspace.id} sid={sid} target={target} running={running} />
      )}
    </section>
  );
}

function NoWorkspace() {
  const [open, setOpen] = useState(false);
  const subjectMode = Boolean(useSubjectStructure().data);
  return (
    <div className="flex flex-1 items-center justify-center">
      <EmptyState
        icon={FolderPlus}
        title={subjectMode ? t("subjects.noSubjectTitle") : t("chat.noWorkspaceTitle")}
        description={subjectMode ? t("subjects.noSubjectBody") : t("chat.noWorkspaceBody")}
        action={
          <Button variant="outline" onClick={() => setOpen(true)} className="pointer-coarse:h-11">
            {subjectMode ? t("subjects.new") : t("sidebar.newWorkspace")}
          </Button>
        }
      />
      <NewWorkspaceDialog open={open} onOpenChange={setOpen} />
    </div>
  );
}

function ChatBody({
  wsId,
  sid,
  target,
  running,
}: {
  wsId: string;
  sid: string | null;
  target: ChatTarget | null;
  running: boolean;
}) {
  const detail = useSession(wsId, sid);
  const live = useChatLive((s) => (sid ? s.turns[sid] : undefined));
  const { data: objects } = useObjects(wsId);
  const setActive = useUiStore((s) => s.setActiveSession);
  const openObject = useUiStore((s) => s.openObject);
  const openSettings = useUiStore((s) => s.setSettingsOpen);
  const bottom = useRef<HTMLDivElement>(null);
  const scroller = useRef<HTMLDivElement>(null);

  // A stored session that no longer exists (deleted elsewhere): fall back to a new chat.
  useEffect(() => {
    if (sid && detail.error) setActive(wsId, null);
  }, [sid, detail.error, setActive, wsId]);

  const entries = detail.data?.entries ?? [];
  const lastPart = live?.parts.at(-1);
  const liveText = live
    ? live.parts.length + Object.keys(live.tools).length + live.errors.length
    : 0;
  useEffect(() => {
    const el = scroller.current;
    if (!el) return;
    const nearBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 160;
    if (nearBottom) bottom.current?.scrollIntoView({ block: "end" });
  }, [entries.length, liveText, lastPart]);

  const status = target?.status;
  const blockedReason = !target
    ? t("chat.providersLoading")
    : !status?.available
      ? t("chat.notReady", { provider: status?.label ?? target.provider })
      : null;

  const { send: sendToAgent } = useAgentSend(wsId);
  const send = async (msg: {
    text: string;
    action?: ChatAction;
    sources?: string[];
  }): Promise<boolean> => {
    const ok = await sendToAgent(msg);
    if (ok) requestAnimationFrame(() => bottom.current?.scrollIntoView({ block: "end" }));
    return ok;
  };

  const stop = () => {
    if (sid)
      void api("POST", `/workspaces/${wsId}/sessions/${sid}/interrupt`).catch((e: Error) =>
        toast.error(e.message),
      );
  };

  const open = (id: string) => openObject(wsId, id);
  // While a live reply exists it stands in for the saved reply to the latest message.
  const lastUser = entries.map((e) => e.kind).lastIndexOf("user");
  const shown = live ? entries.filter((e, i) => e.kind === "user" || i < lastUser) : entries;

  return (
    <>
      <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto" aria-live="polite">
        {sid && detail.isLoading ? (
          <div className="mx-auto w-full max-w-3xl space-y-4 p-4" aria-busy="true">
            <Skeleton className="ml-auto h-12 w-2/3" />
            <Skeleton className="h-20 w-full" />
          </div>
        ) : entries.length === 0 && !live ? (
          <div className="flex h-full flex-col items-center justify-center">
            <EmptyState
              icon={MessageSquare}
              title={t("chat.emptyTitle")}
              description={t("chat.emptyBody")}
              className="py-16"
            />
            {status && !status.available && (
              <div className="mx-4 mb-6 flex max-w-sm items-start gap-2 rounded-lg border px-3 py-2.5 text-[13px]">
                <TriangleAlert
                  className="mt-0.5 size-4 shrink-0 text-muted-foreground"
                  aria-hidden
                />
                <div className="space-y-1">
                  <p>{t("chat.notReady", { provider: status.label })}</p>
                  <button
                    type="button"
                    className="text-muted-foreground underline underline-offset-4 hover:text-foreground"
                    onClick={() => openSettings(true)}
                  >
                    {t("chat.providerSettings")}
                  </button>
                </div>
              </div>
            )}
          </div>
        ) : (
          <div className="mx-auto w-full max-w-3xl space-y-6 px-4 py-5">
            {shown.map((e) =>
              e.kind === "user" ? (
                <UserMessage key={e.id} entry={e} />
              ) : (
                <AssistantMessage
                  key={e.id}
                  view={viewFromEntry(e)}
                  objects={objects}
                  onOpen={open}
                />
              ),
            )}
            {live && <AssistantMessage view={viewFromLive(live)} objects={objects} onOpen={open} />}
            <div ref={bottom} />
          </div>
        )}
      </div>
      <div className="mx-auto w-full max-w-3xl shrink-0">
        <Composer
          wsId={wsId}
          sessionId={sid}
          running={running}
          blockedReason={blockedReason}
          onSend={send}
          onStop={stop}
          onOpen={open}
        />
      </div>
    </>
  );
}
