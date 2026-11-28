import { ConfusedWith } from "@/components/study/learning-aids";
import { useUiStore } from "@/stores/ui";
import type { ReactNode } from "react";
import { GENDERS, reviewUnits, type Vocab, type VocabEntry } from "@mnemo/core";
import { Languages, Pencil, Plus } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { ToggleGroup, ToggleGroupItem } from "@/components/ui/toggle-group";
import { t } from "@/i18n";
import { countDue, dueInfo, dueLabelParts } from "@/lib/due";
import { useRendererEnv } from "../env";
import { ObjectHeader, RendererPage, type HeaderInfo } from "../object-header";
import { VocabTrainer } from "./vocab-trainer";

export function VocabView({ object, header }: { object: Vocab; header: HeaderInfo }) {
  const wsId = useUiStore((s) => s.activeWorkspaceId);
  const env = useRendererEnv();
  const [training, setTraining] = useState(false);
  const [editing, setEditing] = useState<string | null>(null);
  const counts = countDue(env.review.states, reviewUnits(object));
  const from = object.langFrom.toUpperCase();
  const to = object.langTo.toUpperCase();

  if (training) return <VocabTrainer object={object} onClose={() => setTraining(false)} />;

  const remove = (entry: VocabEntry) => {
    const at = object.entries.findIndex((e) => e.id === entry.id);
    void env.patch.remove([entry.id]).then(() =>
      toast(t("vocab.deleted"), {
        action: { label: t("common.undo"), onClick: () => void env.patch.add([entry], at) },
      }),
    );
  };

  return (
    <RendererPage>
      <ObjectHeader
        info={header}
        extraMeta={[`${from} → ${to}`]}
        actions={
          <>
            <Button
              variant="outline"
              onClick={() => setEditing("new")}
              disabled={editing === "new"}
            >
              <Plus />
              {t("vocab.add")}
            </Button>
            {object.entries.length > 0 && (
              <Button onClick={() => setTraining(true)}>
                {counts.due + counts.fresh
                  ? t("vocab.practiceN", { n: counts.due + Math.min(counts.fresh, 20) })
                  : t("vocab.practice")}
              </Button>
            )}
          </>
        }
        className="mb-8"
      />
      {editing === "new" && (
        <EntryEditor
          from={from}
          to={to}
          onCancel={() => setEditing(null)}
          onSave={async (draft) => {
            await env.patch.add([draft]);
            setEditing(null);
          }}
        />
      )}
      {object.entries.length === 0 && editing !== "new" ? (
        <EmptyState
          icon={Languages}
          title={t("vocab.emptyTitle")}
          description={t("vocab.emptyBody")}
          action={
            <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
              <Plus />
              {t("vocab.add")}
            </Button>
          }
        />
      ) : (
        <div className="overflow-hidden rounded-xl border">
          <div className="hidden grid-cols-[1fr_1fr_7rem_2.5rem] gap-4 border-b bg-muted/40 px-4 py-2 text-xs text-muted-foreground md:grid">
            <span>{from}</span>
            <span>{to}</span>
            <span>{t("vocab.dueColumn")}</span>
            <span className="sr-only">{t("vocab.edit")}</span>
          </div>
          <ul className="divide-y" aria-label={t("vocab.entries")}>
            {object.entries.map((e) =>
              editing === e.id ? (
                <li key={e.id} className="p-3">
                  <EntryEditor
                    entry={e}
                    from={from}
                    to={to}
                    onCancel={() => setEditing(null)}
                    onDelete={() => {
                      setEditing(null);
                      remove(e);
                    }}
                    onSave={async (draft) => {
                      await env.patch.update([{ id: e.id, ...draft }]);
                      setEditing(null);
                    }}
                  />
                </li>
              ) : (
                <EntryRow
                  key={e.id}
                  entry={e}
                  due={dueLabelParts(dueInfo(env.review.states, e.id))}
                  onEdit={() => setEditing(e.id)}
                  confused={
                    <ConfusedWith wsId={wsId} item={{ objectId: object.id, itemId: e.id }} />
                  }
                />
              ),
            )}
          </ul>
        </div>
      )}
    </RendererPage>
  );
}

function EntryRow({
  entry,
  due,
  onEdit,
  confused,
}: {
  entry: VocabEntry;
  due: ReturnType<typeof dueLabelParts>;
  onEdit: () => void;
  confused?: ReactNode;
}) {
  return (
    <li
      className="group grid grid-cols-[1fr_2.5rem] items-start gap-x-4 gap-y-1 px-4 py-3 md:grid-cols-[1fr_1fr_7rem_2.5rem]"
      onDoubleClick={onEdit}
      data-testid="vocab-entry"
    >
      <div className="min-w-0">
        <p className="font-medium">
          {entry.term}
          {entry.gender && (
            <span className="ml-1.5 text-xs font-normal text-muted-foreground italic">
              {t(`gender.${entry.gender}`)}
            </span>
          )}
        </p>
        <p className="text-muted-foreground md:hidden">{entry.translation}</p>
        {entry.example && (
          <p className="mt-1 text-[13px] text-muted-foreground italic">{entry.example}</p>
        )}
        {confused}
      </div>
      <Button
        variant="ghost"
        size="icon-sm"
        className="col-start-2 row-start-1 md:col-start-4 md:opacity-0 md:group-focus-within:opacity-100 md:group-hover:opacity-100"
        aria-label={t("vocab.editEntry", { term: entry.term })}
        onClick={onEdit}
      >
        <Pencil />
      </Button>
      <p className="hidden min-w-0 md:col-start-2 md:row-start-1 md:block">{entry.translation}</p>
      <p className="hidden text-xs text-muted-foreground md:col-start-3 md:row-start-1 md:block md:pt-0.5">
        {due.key === "later" ? due.value : t(due.key === "now" ? "deck.dueNow" : "deck.new")}
      </p>
    </li>
  );
}

type Draft = Pick<VocabEntry, "term" | "translation" | "example" | "gender">;

function EntryEditor({
  entry,
  from,
  to,
  onSave,
  onCancel,
  onDelete,
}: {
  entry?: VocabEntry;
  from: string;
  to: string;
  onSave: (draft: Draft) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [term, setTerm] = useState(entry?.term ?? "");
  const [translation, setTranslation] = useState(entry?.translation ?? "");
  const [example, setExample] = useState(entry?.example ?? "");
  const [gender, setGender] = useState<string>(entry?.gender ?? "");
  const [busy, setBusy] = useState(false);
  const valid = term.trim() && translation.trim();

  const save = async () => {
    if (!valid || busy) return;
    setBusy(true);
    try {
      // An emptied example is sent as "" so the patch clears it.
      await onSave({
        term: term.trim(),
        translation: translation.trim(),
        example: example.trim(),
        ...(gender ? { gender: gender as NonNullable<Draft["gender"]> } : {}),
      });
    } catch {
      // shown by the env
    } finally {
      setBusy(false);
    }
  };

  return (
    <form
      className="mb-4 space-y-4 rounded-xl border bg-card p-4 ring-[3px] ring-ring/20"
      aria-label={entry ? t("vocab.edit") : t("vocab.add")}
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => e.key === "Escape" && onCancel()}
    >
      <div className="grid gap-3 md:grid-cols-2">
        <div className="space-y-1.5">
          <Label htmlFor="vocab-term">{t("vocab.term", { lang: from })}</Label>
          <Input id="vocab-term" autoFocus value={term} onChange={(e) => setTerm(e.target.value)} />
        </div>
        <div className="space-y-1.5">
          <Label htmlFor="vocab-translation">{t("vocab.translation", { lang: to })}</Label>
          <Input
            id="vocab-translation"
            value={translation}
            onChange={(e) => setTranslation(e.target.value)}
          />
        </div>
        <div className="space-y-1.5 md:col-span-2">
          <Label htmlFor="vocab-example">{t("vocab.example")}</Label>
          <Input id="vocab-example" value={example} onChange={(e) => setExample(e.target.value)} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-xs text-muted-foreground">{t("vocab.gender")}</span>
        <ToggleGroup
          type="single"
          variant="outline"
          size="sm"
          value={gender}
          onValueChange={setGender}
          aria-label={t("vocab.gender")}
        >
          {GENDERS.map((g) => (
            <ToggleGroupItem key={g} value={g} className="px-3" aria-label={t(`genderName.${g}`)}>
              {t(`gender.${g}`)}
            </ToggleGroupItem>
          ))}
        </ToggleGroup>
        <div className="ml-auto flex gap-2">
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
      </div>
    </form>
  );
}
