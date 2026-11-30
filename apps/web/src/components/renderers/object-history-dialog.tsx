import { useMutation, useQuery } from "@tanstack/react-query";
import { History, Redo2, Undo2 } from "lucide-react";
import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Kbd } from "@/components/palette/kbd";
import { ItemRemovalProposals } from "./item-removal-proposals";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { t } from "@/i18n";
import { useBindings } from "@/stores/shortcuts";
import {
  historyActions,
  objectHistoryQuery,
  replayHistory,
  type HistoryAction,
} from "@/lib/object-history";

export function ObjectHistoryDialog({
  subject,
  object,
  title,
}: {
  subject: string;
  object: string;
  title?: string;
}) {
  const [open, setOpen] = useState(false);
  const history = useQuery({ ...objectHistoryQuery(subject, object), enabled: open });
  const operation = useMutation({
    mutationFn: (action: HistoryAction) => replayHistory(subject, object, action, history.data),
  });
  const candidates = history.data ? historyActions(history.data) : {};
  const waiting = history.isFetching || operation.isPending;
  const bindings = useBindings();
  return (
    <Dialog
      open={open}
      onOpenChange={(value) => {
        setOpen(value);
        operation.reset();
      }}
    >
      <DialogTrigger asChild>
        <Button
          type="button"
          variant="ghost"
          size="icon"
          className="mb-2 size-9 shrink-0 text-muted-foreground"
          aria-label={t("history.label")}
          title={t("history.label")}
        >
          <History />
        </Button>
      </DialogTrigger>
      <DialogContent className="max-h-[85dvh] overflow-y-auto sm:max-w-md" data-object-history>
        <DialogHeader>
          <DialogTitle>{t("history.title")}</DialogTitle>
          <DialogDescription>
            {title ? t("history.forObject", { title }) : t("history.description")}
          </DialogDescription>
        </DialogHeader>
        {open && (
          <ItemRemovalProposals
            key={`${subject}/${object}`}
            subject={subject}
            object={object}
            revision={history.isError ? undefined : history.data?.revision}
            waiting={waiting}
          />
        )}
        {history.isPending && (
          <p role="status" className="text-sm text-muted-foreground">
            {t("history.loading")}
          </p>
        )}
        {history.error && (
          <div className="grid justify-items-start gap-2">
            <p role="alert" className="text-sm text-destructive">
              {history.error.message}
            </p>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={() => void history.refetch()}
            >
              {t("common.retry")}
            </Button>
          </div>
        )}
        {history.data && (
          <>
            <div className="flex gap-2">
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!candidates.undo || waiting}
                onClick={() => operation.mutate("undo")}
              >
                <Undo2 />
                {t("history.undo")}
                <Kbd binding={bindings["object.undo"]} />
              </Button>
              <Button
                type="button"
                size="sm"
                variant="outline"
                disabled={!candidates.redo || waiting}
                onClick={() => operation.mutate("redo")}
              >
                <Redo2 />
                {t("history.redo")}
                <Kbd binding={bindings["object.redo"]} />
              </Button>
            </div>
            {!history.data.exists && (
              <p className="text-sm text-muted-foreground">{t("history.deleted")}</p>
            )}
            {operation.error && (
              <p role="alert" className="text-sm text-destructive">
                {operation.error.message}
              </p>
            )}
            {history.data.operations.length ? (
              <ol className="divide-y divide-border border-y border-border">
                {history.data.operations.map(({ id, author, replay, ts }) => (
                  <li
                    key={id}
                    className="flex flex-wrap items-baseline justify-between gap-x-3 py-2 text-sm"
                  >
                    <span>
                      {t(author === "agent" ? "history.agent" : "history.user")} ·{" "}
                      {t(
                        replay
                          ? (("history.entry." + replay.action) as
                              "history.entry.undo" | "history.entry.redo")
                          : "history.entry.edit",
                      )}
                    </span>
                    <time dateTime={ts} className="text-xs text-muted-foreground">
                      {new Intl.DateTimeFormat(undefined, {
                        dateStyle: "medium",
                        timeStyle: "short",
                      }).format(new Date(ts))}
                    </time>
                  </li>
                ))}
              </ol>
            ) : (
              <p className="text-sm text-muted-foreground">{t("history.empty")}</p>
            )}
          </>
        )}
      </DialogContent>
    </Dialog>
  );
}
