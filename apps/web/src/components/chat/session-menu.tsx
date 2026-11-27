import type { SessionDto } from "@mnemo/core";
import { useMutation } from "@tanstack/react-query";
import { History, SquarePen, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { useSessions } from "@/hooks/use-data";
import { t } from "@/i18n";
import { api, qk, queryClient } from "@/lib/api";
import { relativeTime } from "@/lib/time";
import { cn } from "@/lib/utils";
import { useUiStore } from "@/stores/ui";

/** New chat + the per-workspace chat list. */
export function SessionMenu({ wsId, active }: { wsId: string; active: SessionDto | undefined }) {
  const { data, isLoading } = useSessions(wsId);
  const setActive = useUiStore((s) => s.setActiveSession);
  const [confirm, setConfirm] = useState(false);
  const remove = useMutation({
    mutationFn: (sid: string) => api("DELETE", `/workspaces/${wsId}/sessions/${sid}`),
    onSuccess: () => {
      setActive(wsId, null);
      setConfirm(false);
      void queryClient.invalidateQueries({ queryKey: qk.sessions(wsId) });
    },
    onError: (e) => toast.error(e.message),
  });

  return (
    <div className="flex items-center">
      <Tooltip>
        <TooltipTrigger asChild>
          <Button
            variant="ghost"
            size="icon-sm"
            className="pointer-coarse:size-11"
            aria-label={t("chat.newChat")}
            onClick={() => setActive(wsId, null)}
          >
            <SquarePen />
          </Button>
        </TooltipTrigger>
        <TooltipContent>{t("chat.newChat")}</TooltipContent>
      </Tooltip>
      <DropdownMenu>
        <Tooltip>
          <TooltipTrigger asChild>
            <DropdownMenuTrigger asChild>
              <Button
                variant="ghost"
                size="icon-sm"
                className="pointer-coarse:size-11"
                aria-label={t("chat.history")}
              >
                <History />
              </Button>
            </DropdownMenuTrigger>
          </TooltipTrigger>
          <TooltipContent>{t("chat.history")}</TooltipContent>
        </Tooltip>
        <DropdownMenuContent align="start" className="max-h-[70dvh] w-72 overflow-y-auto">
          <DropdownMenuLabel>{t("chat.history")}</DropdownMenuLabel>
          {isLoading && (
            <DropdownMenuLabel className="font-normal text-muted-foreground">…</DropdownMenuLabel>
          )}
          {data?.length === 0 && (
            <DropdownMenuLabel className="font-normal text-muted-foreground">
              {t("chat.noChats")}
            </DropdownMenuLabel>
          )}
          {data?.map((s) => (
            <DropdownMenuItem
              key={s.id}
              onSelect={() => setActive(wsId, s.id)}
              className={cn(
                "flex-col items-start gap-0.5 pointer-coarse:min-h-11",
                s.id === active?.id && "bg-accent",
              )}
            >
              <span className="w-full truncate">{s.title || t("chat.untitled")}</span>
              <span className="text-xs text-muted-foreground">{relativeTime(s.updatedAt)}</span>
            </DropdownMenuItem>
          ))}
          {active && (
            <>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                variant="destructive"
                onSelect={() => setConfirm(true)}
                className="pointer-coarse:min-h-11"
              >
                <Trash2 />
                {t("chat.deleteChat")}
              </DropdownMenuItem>
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
      <Dialog open={confirm} onOpenChange={setConfirm}>
        <DialogContent className="sm:max-w-sm">
          <DialogHeader>
            <DialogTitle>{t("chat.deleteTitle")}</DialogTitle>
            <DialogDescription>{t("chat.deleteBody")}</DialogDescription>
          </DialogHeader>
          <DialogFooter>
            <Button variant="outline" onClick={() => setConfirm(false)}>
              {t("common.cancel")}
            </Button>
            <Button
              variant="destructive"
              disabled={remove.isPending}
              onClick={() => active && remove.mutate(active.id)}
            >
              {t("chat.deleteChat")}
            </Button>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}
