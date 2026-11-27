import type { Sheet, SheetSection } from "@mnemo/core";
import { FileText, Pencil, Plus, Printer } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { EmptyState } from "@/components/empty-state";
import { Markdown } from "@/components/markdown/markdown";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { t } from "@/i18n";
import { useRendererEnv } from "../env";
import { ObjectHeader, RendererPage, type HeaderInfo } from "../object-header";

/** Study sheet: Markdown sections at a 720 px reading width, print-ready. */
export function SheetView({ object, header }: { object: Sheet; header: HeaderInfo }) {
  const env = useRendererEnv();
  const [editing, setEditing] = useState<string | null>(null);

  const remove = (s: SheetSection) => {
    const at = object.sections.findIndex((x) => x.id === s.id);
    void env.patch.remove([s.id]).then(() =>
      toast(t("sheet.deleted"), {
        action: { label: t("common.undo"), onClick: () => void env.patch.add([s], at) },
      }),
    );
  };

  return (
    <RendererPage>
      <div className="mx-auto max-w-[720px]" data-print-root>
        <ObjectHeader
          info={header}
          actions={
            <div className="flex gap-2 print:hidden">
              <Button variant="outline" onClick={() => setEditing("new")}>
                <Plus />
                {t("sheet.addSection")}
              </Button>
              {object.sections.length > 0 && (
                <Button variant="outline" onClick={() => window.print()}>
                  <Printer />
                  {t("sheet.print")}
                </Button>
              )}
            </div>
          }
          className="mb-10"
        />
        {object.sections.length === 0 && editing !== "new" ? (
          <EmptyState
            icon={FileText}
            title={t("sheet.emptyTitle")}
            description={t("sheet.emptyBody")}
            action={
              <Button variant="outline" size="sm" onClick={() => setEditing("new")}>
                <Plus />
                {t("sheet.addSection")}
              </Button>
            }
          />
        ) : (
          <article className="space-y-10">
            {object.sections.map((s) =>
              editing === s.id ? (
                <SectionEditor
                  key={s.id}
                  section={s}
                  onCancel={() => setEditing(null)}
                  onDelete={() => {
                    setEditing(null);
                    remove(s);
                  }}
                  onSave={async (d) => {
                    await env.patch.update([{ id: s.id, ...d }]);
                    setEditing(null);
                  }}
                />
              ) : (
                <section
                  key={s.id}
                  className="group relative break-inside-avoid-page"
                  aria-labelledby={`h-${s.id}`}
                >
                  <div className="mb-3 flex items-start gap-2">
                    <h2 id={`h-${s.id}`} className="flex-1 text-lg">
                      {s.heading}
                    </h2>
                    <Button
                      variant="ghost"
                      size="icon-sm"
                      className="-mt-0.5 sm:opacity-0 sm:group-focus-within:opacity-100 sm:group-hover:opacity-100 print:hidden"
                      aria-label={t("sheet.editSection", { heading: s.heading })}
                      onClick={() => setEditing(s.id)}
                    >
                      <Pencil />
                    </Button>
                  </div>
                  <Markdown>{s.markdown}</Markdown>
                </section>
              ),
            )}
            {editing === "new" && (
              <SectionEditor
                onCancel={() => setEditing(null)}
                onSave={async (d) => {
                  await env.patch.add([d]);
                  setEditing(null);
                }}
              />
            )}
          </article>
        )}
      </div>
    </RendererPage>
  );
}

function SectionEditor({
  section,
  onSave,
  onCancel,
  onDelete,
}: {
  section?: SheetSection;
  onSave: (d: { heading: string; markdown: string }) => Promise<void>;
  onCancel: () => void;
  onDelete?: () => void;
}) {
  const [heading, setHeading] = useState(section?.heading ?? "");
  const [markdown, setMarkdown] = useState(section?.markdown ?? "");
  const [busy, setBusy] = useState(false);
  const save = async () => {
    if (!heading.trim() || busy) return;
    setBusy(true);
    try {
      await onSave({ heading: heading.trim(), markdown });
    } catch {
      // shown by the env
    } finally {
      setBusy(false);
    }
  };
  return (
    <form
      className="space-y-3 rounded-xl border bg-card p-4 ring-[3px] ring-ring/20 print:hidden"
      aria-label={
        section ? t("sheet.editSection", { heading: section.heading }) : t("sheet.addSection")
      }
      onSubmit={(e) => {
        e.preventDefault();
        void save();
      }}
      onKeyDown={(e) => {
        if (e.key === "Escape") onCancel();
        if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) void save();
      }}
    >
      <div className="space-y-1.5">
        <Label htmlFor="section-heading">{t("sheet.heading")}</Label>
        <Input
          id="section-heading"
          autoFocus
          value={heading}
          onChange={(e) => setHeading(e.target.value)}
        />
      </div>
      <div className="space-y-1.5">
        <Label htmlFor="section-md">{t("sheet.body")}</Label>
        <Textarea
          id="section-md"
          rows={10}
          className="font-mono text-[13px]"
          value={markdown}
          onChange={(e) => setMarkdown(e.target.value)}
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <p className="mr-auto text-xs text-muted-foreground">{t("sheet.editorHint")}</p>
        {onDelete && (
          <Button type="button" variant="ghost" className="text-destructive" onClick={onDelete}>
            {t("common.delete")}
          </Button>
        )}
        <Button type="button" variant="outline" onClick={onCancel}>
          {t("common.cancel")}
        </Button>
        <Button type="submit" disabled={!heading.trim() || busy}>
          {t("common.save")}
        </Button>
      </div>
    </form>
  );
}
