import type { SessionDto } from "@mnemo/core";
import { useCallback } from "react";
import { toast } from "sonner";
import type { AgentRequest } from "@/components/renderers/env";
import { useChatTarget } from "@/hooks/use-chat-target";
import { useSession } from "@/hooks/use-data";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { useUiStore } from "@/stores/ui";

/**
 * Sends a message (optionally an MCP prompt action) to the workspace's active chat, starting a
 * new session when there is none. Used by the composer and by canvas buttons.
 */
export function useAgentSend(wsId: string | undefined) {
  const sid = useUiStore((s) => (wsId ? (s.activeSession[wsId] ?? null) : null));
  const setActive = useUiStore((s) => s.setActiveSession);
  const session = useSession(wsId, sid).data?.session;
  const target = useChatTarget(session);
  const ready = Boolean(target?.status?.available);

  const send = useCallback(
    async (msg: AgentRequest): Promise<boolean> => {
      if (!wsId || !target) return false;
      if (!target.status?.available) {
        toast.error(t("chat.notReady", { provider: target.status?.label ?? target.provider }));
        return false;
      }
      try {
        let id = sid;
        if (!id) {
          const s = await api<SessionDto>("POST", `/workspaces/${wsId}/sessions`, {
            provider: target.provider,
            ...(target.model ? { model: target.model } : {}),
          });
          id = s.id;
          setActive(wsId, id);
        }
        await api("POST", `/workspaces/${wsId}/sessions/${id}/messages`, {
          text: msg.text,
          ...(msg.sources?.length ? { sources: msg.sources } : {}),
          ...(msg.action
            ? { action: { name: msg.action, ...(msg.args ? { args: msg.args } : {}) } }
            : {}),
        });
        void queryClient.invalidateQueries({ queryKey: qk.session(wsId, id) });
        return true;
      } catch (e) {
        toast.error((e as Error).message);
        return false;
      }
    },
    [wsId, target, sid, setActive],
  );

  return { send, ready, target };
}
