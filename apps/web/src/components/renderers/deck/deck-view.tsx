import { ConfusedWith } from "@/components/study/learning-aids";
import { useUiStore } from "@/stores/ui";
import type { ReactNode } from "react";
import { CARD_KINDS, reviewUnits, type Deck, type DeckCard } from "@mnemo/core";
import { Copy, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Markdown } from "@/components/markdown/markdown";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { t } from "@/i18n";
import { clozeBack, clozeFront } from "@/lib/cloze";
import { countDue, dueInfo, dueLabelParts } from "@/lib/due";
import { cn } from "@/lib/utils";
import { useRendererEnv } from "../env";
import { ObjectHeader, RendererPage, type HeaderInfo } from "../object-header";
import { ReviewSession } from "../review/review-session";

/** New units per session, same as the server's default `newLimit`. */
const NEW_PER_SESSION = 20;

export function DeckView({ object, header }: { object: Deck; header: HeaderInfo }) {
  const wsId = useUiStore((s) => s.activeWorkspaceId);
  const env = useRendererEnv();
  const [studying, setStudying] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const counts = countDue(env.review.states, reviewUnits(object));
  const studyCount = counts.due + Math.min(counts.fresh, NEW_PER_SESSION);

  if (studying)
    return (
      <ReviewSession
        object={object}
        subjectHue={header.workspaceHue}
        onClose={() => setStudying(false)}
      />
    );

  const remove = (card: DeckCard) => {
    const at = object.cards.findIndex((c) => c.id === card.id);
    void env.patch.remove([card.id]).then(() =>
      toast(t("deck.deleted"), {
        action: { label: t("common.undo"), onClick: () => void env.patch.add([card], at) },
      }),
    );
  };

  return (
    <RendererPage>
      <ObjectHeader
        info={header}
        extraMeta={
          env.review.states && object.cards.length
            ? [t("deck.dueMeta", { n: studyCount })]
            : undefined
        }
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setEditing("new")}
              disabled={editing === "new"}
            >
              <Plus />
              {t("deck.addCard")}
            </Button>
            {object.cards.length > 0 && (
              <Button onClick={() => setStudying(true)} disabled={studyCount === 0}>
                {studyCount ? t("deck.study", { n: studyCount }) : t("deck.caughtUp")}
              </Button>
            )}
          </>
        }
        className="mb-8"
      />
      {editing === "new" && (
        <div className="mb-4">
          <CardEditor
            onCancel={() => setEditing(null)}
            onSave={async (draft) => {
              await env.patch.add([draft], 0);
              setEditing(null);
            }}
          />
        </div>
      )}
      {object.cards.length === 0 && editing !== "new" ? (
        <EmptyState
          icon={Copy}
          title={t("deck.emptyTitle")}
          description={t("deck.emptyBody")}
          action={
            <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus />
              {t("deck.addCard")}
            </Button>
          }
        />
      ) : (
        <ul className="grid gap-4 sm:grid-cols-2 xl:grid-cols-3" aria-label={t("deck.cards")}>
          {object.cards.map((card) =>
            editing === card.id ? (
              <li key={card.id} className="sm:col-span-2 xl:col-span-3">
                <CardEditor
                  card={card}
                  onCancel={() => setEditing(null)}
                  onDelete={() => {
                    setEditing(null);
                    remove(card);
                  }}
                  onSave={async (draft) => {
                    await env.patch.update([{ id: card.id, ...draft }]);
                    setEditing(null);
                  }}
                />
              </li>
            ) : (
              <CardTile
                key={card.id}
                card={card}
                due={dueLabelParts(dueInfo(env.review.states, card.id))}
                onEdit={() => setEditing(card.id)}
                confused={
                  <ConfusedWith wsId={wsId} item={{ objectId: object.id, itemId: card.id }} />
                }
              />
            ),
          )}
        </ul>
      )}
    </RendererPage>
  );
}

function CardTile({
  card,
  due,
  onEdit,
  confused,
}: {
  card: DeckCard;
  due: ReturnType<typeof dueLabelParts>;
  onEdit: () => void;
  confused?: ReactNode;
}) {
  const front = card.kind === "cloze" ? clozeFront(card.front) : card.front;
  const back =
    card.kind === "cloze"
      ? [clozeBack(card.front), card.back].filter(Boolean).join("\n\n")
      : card.back;
  return (
    <li
      className="group flex flex-col gap-3 rounded-xl border bg-card p-5"
      onDoubleClick={onEdit}
      data-testid="deck-card"
    >
      <div className="flex items-center gap-2">
        <Badge variant="secondary" className="font-normal">
          {t(`card.${card.kind}`)}
        </Badge>
        <span
          className={cn(
            "ml-auto text-xs text-muted-foreground",
            due.key === "now" && "text-foreground",
          )}
        >
          {due.key === "later" ? due.value : t(due.key === "now" ? "deck.dueNow" : "deck.new")}
        </span>
        <Button
          variant="ghost"
          size="icon-sm"
          className="-my-1 -mr-2 text-muted-foreground sm:w-0 sm:overflow-hidden sm:opacity-0 sm:group-focus-within:w-8 sm:group-focus-within:opacity-100 sm:group-hover:w-8 sm:group-hover:opacity-100"
          aria-label={t("deck.editCard")}
          onClick={onEdit}
        >
          <Pencil />
        </Button>
      </div>
      <Markdown size="card" className="text-[15px] font-medium">
        {front}
      </Markdown>
      {back && (
        <>
          <hr className="border-dashed" />
          <Markdown className="text-muted-foreground">{back}</Markdown>
        </>
      )}
      {confused}
    </li>
  );
}

type Draft = Pick<DeckCard, "kind" | "front" | "back">;

function CardEditor({
  card,
  onSave,
  onCancel,
  onDelete,
}: {
  card?: DeckCard;
  onSave: (draft: Draft) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [draft, setDraft] = useState<Draft>({
    kind: card?.kind ?? "basic",
    front: card?.front ?? "",
    back: card?.back ?? "",
  });
  const [busy, setBusy] = useState(false);
  const cloze = draft.kind === "cloze";
  const valid = draft.front.trim() && (cloze || draft.back.trim());

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      await onSave({ ...draft, front: draft.front.trim(), back: draft.back.trim() });
    } catch {
      // the env already showed the error
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="space-y-4 rounded-xl border bg-card p-5 ring-[3px] ring-ring/20"
      aria-label={card ? t("deck.editCard") : t("deck.addCard")}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void save();
      }}
    >
      <ToggleGroup
        type="single"
        variant="outline"
        size="sm"
        value={draft.kind}
        onValueChange={(v) => v && setDraft({ ...draft, kind: v as Draft["kind"] })}
        aria-label={t("deck.kind")}
      >
        {CARD_KINDS.map((k) => (
          <ToggleGroupItem key={k} value={k} className="px-3">
            {t(`card.${k}`)}
          </ToggleGroupItem>
        ))}
      </ToggleGroup>
      <div className="grid gap-4 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="card-front">{cloze ? t("deck.clozeText") : t("deck.front")}</Label>
          <Textarea
            id="card-front"
            autoFocus
            rows={4}
            value={draft.front}
            placeholder={cloze ? t("deck.clozePlaceholder") : ""}
            onChange={(e) => setDraft({ ...draft, front: e.target.value })}
          />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="card-back">{cloze ? t("deck.extra") : t("deck.back")}</Label>
          <Textarea
            id="card-back"
            rows={4}
            value={draft.back}
            onChange={(e) => setDraft({ ...draft, back: e.target.value })}
          />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-xs text-muted-foreground">{t("deck.editorHint")}</p>
        {onDelete && (
          <Button type="button" variant="ghost" className="text-destructive" onClick={onDelete}>
            {t("common.delete")}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={!valid || busy}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}
