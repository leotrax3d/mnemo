import type { ChangeEvent, ChatEvent, IngestJobEvent } from "@mnemo/core";
import { useEffect } from "react";
import { qk, queryClient } from "@/lib/api";
import { useChatLive } from "@/stores/chat-live";
import { useIngest } from "@/stores/ingest";

type ServerEvent = ChangeEvent | ChatEvent | IngestJobEvent | { kind: "plugin.event" };

/** Routes one `/api/events` message into the query cache and the live chat store. */
export function handleServerEvent(e: ServerEvent): void {
  const live = useChatLive.getState();
  switch (e.kind) {
    case "workspace.created":
    case "workspace.updated":
    case "workspace.deleted":
      void queryClient.invalidateQueries({ queryKey: qk.workspaces });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      break;
    case "object.created":
    case "object.updated":
    case "object.deleted":
    case "object.invalid":
      void queryClient.invalidateQueries({ queryKey: qk.objects(e.workspaceId) });
      void queryClient.invalidateQueries({ queryKey: qk.object(e.workspaceId, e.objectId) });
      void queryClient.invalidateQueries({ queryKey: qk.objectHistory(e.workspaceId, e.objectId) });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      void queryClient.invalidateQueries({ queryKey: qk.workspaces });
      break;
    case "review.recorded":
      void queryClient.invalidateQueries({ queryKey: qk.srs(e.workspaceId, e.objectId) });
      void queryClient.invalidateQueries({ queryKey: qk.overview });
      break;
    case "chat.session":
      void queryClient.invalidateQueries({ queryKey: qk.sessions(e.workspaceId) });
      if (e.change !== "deleted") {
        void queryClient.invalidateQueries({ queryKey: qk.session(e.workspaceId, e.sessionId) });
      }
      break;
    case "chat.turn":
      if (e.status === "running") {
        live.start(e.sessionId, e.turnId);
        void queryClient.invalidateQueries({ queryKey: qk.session(e.workspaceId, e.sessionId) });
      } else {
        live.finish(e.sessionId, e.turnId);
        // Swap the live reply for the saved one once the transcript is back.
        void queryClient
          .invalidateQueries({ queryKey: qk.session(e.workspaceId, e.sessionId) })
          .then(() => live.clear(e.sessionId, e.turnId));
        void queryClient.invalidateQueries({ queryKey: qk.sessions(e.workspaceId) });
      }
      break;
    case "chat.event":
      live.apply(e.sessionId, e.turnId, e.event);
      break;
    case "ingest.job":
      useIngest.getState().upsert(e.job);
      break;
    case "plugin.event":
      void queryClient.invalidateQueries({ queryKey: ["plugins"] });
      break;
    default:
      break;
  }
}

/** One WebSocket to the server for the app's lifetime, with backoff reconnect. */
export function useServerEvents(): void {
  useEffect(() => {
    let socket: WebSocket | null = null;
    let stopped = false;
    let retry = 0;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const connect = () => {
      const proto = location.protocol === "https:" ? "wss" : "ws";
      socket = new WebSocket(`${proto}://${location.host}/api/events`);
      socket.onopen = () => {
        // Anything may have changed while disconnected.
        if (retry > 0) void queryClient.invalidateQueries();
        retry = 0;
      };
      socket.onmessage = (msg) => {
        try {
          handleServerEvent(JSON.parse(String(msg.data)) as ServerEvent);
        } catch {
          // ignore malformed messages
        }
      };
      socket.onclose = () => {
        if (stopped) return;
        retry++;
        timer = setTimeout(connect, Math.min(10_000, 500 * 2 ** Math.min(retry, 5)));
      };
    };
    connect();
    return () => {
      stopped = true;
      clearTimeout(timer);
      socket?.close();
    };
  }, []);
}
